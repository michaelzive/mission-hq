package com.family.missionhq.calendar;

import com.family.missionhq.common.DomainException;
import com.family.missionhq.household.HouseholdClock;
import com.family.missionhq.kid.Kid;
import com.family.missionhq.kid.KidRepository;
import com.family.missionhq.mission.Behaviour;
import com.family.missionhq.mission.BehaviourRepository;
import com.family.missionhq.mission.MissionService;
import com.family.missionhq.mission.MissionService.MissionCard;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * A kid's missions as a read-only calendar that apps such as Skylight subscribe to by URL. Daily missions are one all-day
 * event per day, weekly ones a bar across their Monday-to-Sunday week. Days are written out one by one instead of as a
 * repeating event, so a finished mission can be ticked on its own day. A bonus mission stays out until its date, as in
 * the kid app.
 */
@Service @RequiredArgsConstructor
public class CalendarFeedService {
    /** Days shown, today included. */
    static final int DAYS_AHEAD = 28;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final CalendarFeedRepository feeds;
    private final KidRepository kids;
    private final BehaviourRepository behaviours;
    private final MissionService missions;
    private final HouseholdClock clock;

    @Transactional(readOnly = true)
    public Optional<String> token(Kid kid) { return feeds.findById(kid.getId()).map(CalendarFeed::getToken); }

    /** The kid's link, made on first use. To replace a link that got out, remove it and create a new one. */
    @Transactional
    public String create(Kid kid) {
        return feeds.findById(kid.getId()).orElseGet(() -> {
            byte[] bytes = new byte[32];
            RANDOM.nextBytes(bytes);
            var f = new CalendarFeed();
            f.setKidId(kid.getId());
            f.setToken(HexFormat.of().formatHex(bytes));
            return feeds.save(f);
        }).getToken();
    }

    @Transactional
    public void remove(Kid kid) { feeds.deleteById(kid.getId()); }

    /** The calendar behind a link. An unknown or removed token reads as not found. */
    @Transactional(readOnly = true)
    public String render(String token) {
        var kid = feeds.findByToken(token).flatMap(f -> kids.findById(f.getKidId())).orElseThrow(() -> DomainException.notFound("calendar"));
        var now = clock.now(kid.getHouseholdId());
        return ICalendar.write(kid.getCallsign() + "'s missions", now.toInstant(), events(kid, now.toLocalDate()));
    }

    private List<ICalendar.Event> events(Kid kid, LocalDate today) {
        var cards = missions.cardsFor(kid, today).stream().collect(Collectors.toMap(MissionCard::behaviourId, Function.identity()));
        var last = today.plusDays(DAYS_AHEAD - 1);
        var out = new ArrayList<ICalendar.Event>();
        for (var b : behaviours.findByHouseholdIdAndActiveTrue(kid.getHouseholdId())) {
            if (!b.isFor(kid.getId())) continue;
            var status = Optional.ofNullable(cards.get(b.getId())).map(MissionCard::status).orElse("TODO");
            switch (b.getKind()) {
                case BONUS -> { if (b.visibleOn(today)) add(out, kid, b, today, today, today, status); }
                case DAILY -> {
                    for (var d = today; !d.isAfter(last); d = d.plusDays(1))
                        if (b.visibleOn(d)) add(out, kid, b, d, d, d, d.equals(today) ? status : "TODO");
                }
                case WEEKLY -> {
                    var thisWeek = b.periodStart(today);
                    for (var monday = thisWeek; !monday.isAfter(last); monday = monday.plusWeeks(1)) {
                        var from = later(monday, b.getStartDate());
                        var to = earlier(monday.with(DayOfWeek.SUNDAY), b.getEndDate());
                        if (to.isBefore(from) || to.isBefore(today)) continue;
                        // turned down only closes the day, so the week's bar stays up
                        add(out, kid, b, monday, from, to, monday.equals(thisWeek) && !status.equals("REJECTED") ? status : "TODO");
                    }
                }
            }
        }
        return out;
    }

    /** {@code period}: the day or week this is for, which keeps the event's id steady when its dates are edited. */
    private static void add(List<ICalendar.Event> out, Kid kid, Behaviour b, LocalDate period, LocalDate from, LocalDate to, String status) {
        var summary = switch (status) {
            case "APPROVED" -> "✓ " + b.getTitle();
            case "PENDING" -> b.getTitle() + " · waiting for OK";
            case "REJECTED" -> null;   // closed for the day; no need to put that on the family's wall
            default -> b.getTitle() + " · " + b.getPoints() + " pts";
        };
        if (summary == null) return;
        var description = (b.getDescription() == null ? "" : b.getDescription() + "\n\n") + "Report it in the Mission HQ app.";
        out.add(new ICalendar.Event("mission-" + b.getId() + "-kid-" + kid.getId() + "-" + period + "@missionhq", from, to, summary, description));
    }

    private static LocalDate later(LocalDate a, LocalDate b) { return b == null || a.isAfter(b) ? a : b; }
    private static LocalDate earlier(LocalDate a, LocalDate b) { return b == null || a.isBefore(b) ? a : b; }
}
