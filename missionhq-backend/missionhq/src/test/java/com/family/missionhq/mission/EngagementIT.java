package com.family.missionhq.mission;

import com.family.missionhq.celebration.CelebrationService;
import com.family.missionhq.common.DomainException;
import com.family.missionhq.household.Household;
import com.family.missionhq.household.HouseholdRepository;
import com.family.missionhq.household.Parent;
import com.family.missionhq.household.ParentRepository;
import com.family.missionhq.kid.Kid;
import com.family.missionhq.kid.KidRepository;
import com.family.missionhq.kid.KidService;
import com.family.missionhq.ledger.LedgerService;
import com.family.missionhq.ledger.PointEntry;
import com.family.missionhq.push.PushRequested;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.event.ApplicationEvents;
import org.springframework.test.context.event.RecordApplicationEvents;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Late reports, parent-logging, trusted (photo-less) missions, weekly missions, the rebuilt streak, the evening reminder and undoing awards. Requires Docker. */
@SpringBootTest @Testcontainers @ActiveProfiles("dev") @RecordApplicationEvents
class EngagementIT {
    @Container @ServiceConnection
    static PostgreSQLContainer<?> pg = new PostgreSQLContainer<>("postgres:16-alpine");

    static final ZoneId SAST = ZoneId.of("Africa/Johannesburg");
    static final LocalDate MON = LocalDate.of(2026, 10, 5), TUE = MON.plusDays(1), WED = MON.plusDays(2);

    @TestConfiguration static class Clocks {
        @Bean @Primary MutableClock testClock() { return new MutableClock(); }
    }

    @Autowired MutableClock clock;
    @Autowired MissionService missions;
    @Autowired BehaviourService behaviours;
    @Autowired StreakService streaks;
    @Autowired UndoService undo;
    @Autowired LedgerService ledger;
    @Autowired CelebrationService celebrations;
    @Autowired MissionReminder reminder;
    @Autowired KidService kidService;
    @Autowired KidRepository kids;
    @Autowired HouseholdRepository households;
    @Autowired ParentRepository parents;
    @Autowired ApplicationEvents events;
    @Autowired org.springframework.jdbc.core.JdbcTemplate jdbc;

    Parent dad;

    @BeforeEach void setup() {
        dad = parents.findByEmail("dad@example.com").orElseThrow();   // household 1, Africa/Johannesburg by default
        at(WED, 10, 0);
    }

    @Test void aMissionWithNoPhotoIsApprovedOnTheSpotAndCountsForTheStreak() {
        var kid = newKid();
        var bed = mission(kid, "Make bed", 10, Behaviour.Kind.DAILY, false);
        var c = missions.submit(kid, bed.getId(), WED, null);
        assertThat(c.getStatus()).isEqualTo(MissionCompletion.Status.APPROVED);
        assertThat(c.getReviewedBy()).isNull();
        kid = reload(kid);
        assertThat(kid.getBalance()).isEqualTo(10);
        assertThat(streaks.current(kid).days()).isEqualTo(1);
    }

    @Test void aParentLoggedMissionPaysTheReducedRateAndSkipsTheStreak() {
        var kid = newKid();
        var dishes = mission(kid, "Dishes", 15, Behaviour.Kind.DAILY, true);
        var c = missions.logForKid(dad, kid, dishes.getId(), WED);
        assertThat(c.isLoggedByParent()).isTrue();
        assertThat(c.getPointsAwarded()).isEqualTo(8);   // 50% of 15, rounded up
        kid = reload(kid);
        assertThat(kid.getBalance()).isEqualTo(8);
        assertThat(streaks.current(kid).days()).isZero();
        var card = card(kid, dishes, WED);
        assertThat(card.status()).isEqualTo("APPROVED");
        assertThat(card.loggedByParent()).isTrue();
        var k = kid;
        assertThatThrownBy(() -> missions.submit(k, dishes.getId(), WED, "photo")).isInstanceOf(DomainException.class);
    }

    @Test void loggingAMissionTheKidAlreadyReportedApprovesTheirReportAtFullPoints() {
        var kid = newKid();
        var homework = mission(kid, "Homework", 20, Behaviour.Kind.DAILY, true);
        missions.submit(kid, homework.getId(), WED, "photo");
        var c = missions.logForKid(dad, kid, homework.getId(), WED);
        assertThat(c.isLoggedByParent()).isFalse();
        assertThat(c.getPointsAwarded()).isEqualTo(20);
        assertThat(streaks.current(reload(kid)).days()).isEqualTo(1);
    }

    @Test void yesterdayCanBeReportedUntilNoonButNoEarlier() {
        var kid = newKid();
        var reading = mission(kid, "Reading", 10, Behaviour.Kind.DAILY, true);
        at(WED, 11, 59);
        missions.submit(kid, reading.getId(), TUE, "photo");
        at(WED, 12, 0);
        assertThatThrownBy(() -> missions.submit(kid, reading.getId(), TUE, "photo")).hasMessageContaining("no longer be reported");
        at(WED, 9, 0);
        assertThatThrownBy(() -> missions.submit(kid, reading.getId(), MON, "photo")).hasMessageContaining("no longer be reported");
        assertThatThrownBy(() -> missions.submit(kid, reading.getId(), WED.plusDays(1), "photo")).hasMessageContaining("no longer be reported");
    }

    @Test void aLateReportApprovedOutOfOrderStillKeepsTheStreak() {
        var kid = newKid();
        var chore = mission(kid, "Chore", 10, Behaviour.Kind.DAILY, true);
        at(MON, 18, 0);
        missions.approve(missions.submit(kid, chore.getId(), MON, "photo").getId(), dad, 0);
        at(WED, 8, 0);
        var today = missions.submit(kid, chore.getId(), WED, "photo");      // reported first...
        var late = missions.submit(kid, chore.getId(), TUE, "photo");       // ...then yesterday's, late
        missions.approve(today.getId(), dad, 0);                           // approved in queue order
        missions.approve(late.getId(), dad, 0);
        var streak = streaks.current(reload(kid));
        assertThat(streak.days()).isEqualTo(3);
        assertThat(streak.freezeReady()).isTrue();
    }

    @Test void aSevenDayMilestoneIsPaidOnceEvenWhenTheStreakIsRecomputed() {
        var kid = newKid();
        var chore = mission(kid, "Chore", 10, Behaviour.Kind.DAILY, false);
        for (int i = 6; i >= 0; i--) { at(WED.minusDays(i), 18, 0); missions.submit(kid, chore.getId(), WED.minusDays(i), null); }
        kid = reload(kid);
        assertThat(kid.getStreakDays()).isEqualTo(7);
        assertThat(kid.getBalance()).isEqualTo(7 * 10 + StreakService.MILESTONE_BONUS);
        streaks.afterApproval(kid, null);
        assertThat(reload(kid).getBalance()).isEqualTo(7 * 10 + StreakService.MILESTONE_BONUS);
    }

    @Test void aWeeklyMissionStaysDoneUntilMonday() {
        var kid = newKid();
        var room = mission(kid, "Tidy room", 30, Behaviour.Kind.WEEKLY, false);
        at(MON, 17, 0);
        missions.submit(kid, room.getId(), MON, null);
        at(WED, 17, 0);
        assertThat(card(kid, room, WED).status()).isEqualTo("APPROVED");
        assertThat(card(kid, room, WED).weekly()).isTrue();
        assertThatThrownBy(() -> missions.submit(kid, room.getId(), WED, null)).hasMessageContaining("this week");
        at(MON.plusWeeks(1), 17, 0);
        assertThat(card(kid, room, MON.plusWeeks(1)).status()).isEqualTo("TODO");
    }

    @Test void theEveningReminderGoesOnceAndOnlyToKidsWithMissionsLeft() {
        var hh = new Household(); hh.setName("Reminder family"); households.save(hh);
        var p = new Parent(); p.setHouseholdId(hh.getId()); p.setName("Mum"); p.setEmail("mum-" + hh.getId() + "@example.com"); p.setPasswordHash("x");
        p = parents.save(p);
        var busy = kidService.create(hh.getId(), "Busy", "HERO");
        var done = kidService.create(hh.getId(), "Done", "HERO");
        behaviours.create(p, busy, new BehaviourService.Input("Feed the dog", null, 10, Behaviour.Kind.DAILY, true, null, null, null, true));
        var tidy = behaviours.create(p, done, new BehaviourService.Input("Tidy up", null, 10, Behaviour.Kind.DAILY, false, null, null, null, true));
        at(WED, 17, 0);
        missions.submit(done, tidy.getId(), WED, null);

        at(WED, 18, 0);
        reminder.tick();
        assertThat(remindersTo(busy, done)).isZero();

        at(WED, 18, 40);
        reminder.tick();
        reminder.tick();
        assertThat(remindersTo(busy)).isEqualTo(1);
        assertThat(remindersTo(done)).isZero();
    }

    @Test void theReminderTimeIsStoredAsTheWallClockTimeWhateverTheServersZone() {
        var hh = new Household(); hh.setName("Clock family"); hh.setReminderTime(java.time.LocalTime.of(19, 0)); households.save(hh);
        assertThat(jdbc.queryForObject("select reminder_time from household where id = ?", String.class, hh.getId())).isEqualTo("19:00");
        assertThat(households.findById(hh.getId()).orElseThrow().getReminderTime()).isEqualTo(java.time.LocalTime.of(19, 0));
    }

    @Test void undoingAMissionTakesBackItsPointsAndBonusAndPutsTheReportBackInTheQueue() {
        var kid = newKid();
        var chore = mission(kid, "Chore", 80, Behaviour.Kind.DAILY, true);
        var c = missions.submit(kid, chore.getId(), WED, "photo");
        missions.approve(c.getId(), dad, 25);                             // 105 lifetime: Private
        assertThat(reload(kid).getRankOrdinal()).isEqualTo(1);

        undo.undo(dad, kid.getId(), award(kid, PointEntry.Type.MISSION).id());
        kid = reload(kid);
        assertThat(kid.getBalance()).isZero();
        assertThat(kid.getLifetimeEarned()).isZero();
        assertThat(kid.getRankOrdinal()).isZero();
        assertThat(kid.getStreakDays()).isZero();
        assertThat(card(kid, chore, WED).status()).isEqualTo("PENDING");
        assertThat(celebrations.unplayed(kid.getId())).isEmpty();
        assertThat(undo.recentAwards(kid)).hasSize(2).allMatch(UndoService.Award::undone);

        missions.approve(c.getId(), dad, 0);                              // decided again, paid once
        ledger.reconcile(reload(kid));                                    // the cached totals agree with the ledger
        assertThat(reload(kid).getBalance()).isEqualTo(80);
        assertThat(reload(kid).getLifetimeEarned()).isEqualTo(80);
    }

    @Test void anAwardIsUndoneOnceAndOnlyByItsOwnHousehold() {
        var kid = newKid();
        ledger.award(kid, 30, PointEntry.Type.BONUS, null, "Oops", dad.getId());
        ledger.spend(reload(kid), 20, null);
        var oops = award(kid, PointEntry.Type.BONUS).id();
        var hh = new Household(); hh.setName("Next door"); households.save(hh);
        var stranger = new Parent(); stranger.setHouseholdId(hh.getId());
        assertThatThrownBy(() -> undo.undo(stranger, kid.getId(), oops)).hasMessageContaining("not found");
        assertThatThrownBy(() -> undo.undo(dad, newKid().getId(), oops)).hasMessageContaining("not found");

        undo.undo(dad, kid.getId(), oops);
        assertThat(reload(kid).getBalance()).isEqualTo(-20);              // already spent: owed, not forgiven
        assertThatThrownBy(() -> undo.undo(dad, kid.getId(), oops)).hasMessageContaining("already undone");
    }

    @Test void undoingABonusLeavesAnIdenticalOnesCelebrationAlone() {
        var kid = newKid();
        var first = ledger.award(kid, 15, PointEntry.Type.BONUS, null, "HQ impressed", dad.getId());
        celebrations.bonus(kid, first.getId(), 15, "HQ impressed");
        celebrations.ack(kid.getId(), celebrations.unplayed(kid.getId()).getFirst().getId());
        var second = ledger.award(reload(kid), 15, PointEntry.Type.BONUS, null, "HQ impressed", dad.getId());
        celebrations.bonus(kid, second.getId(), 15, "HQ impressed");

        undo.undo(dad, kid.getId(), first.getId());
        assertThat(celebrations.unplayed(kid.getId())).hasSize(1);
        undo.undo(dad, kid.getId(), second.getId());
        assertThat(celebrations.unplayed(kid.getId())).isEmpty();
    }

    @Test void undoingAParentLoggedMissionOpensItAgainForTheKid() {
        var kid = newKid();
        var dishes = mission(kid, "Dishes", 10, Behaviour.Kind.DAILY, false);
        missions.logForKid(dad, kid, dishes.getId(), WED);
        undo.undo(dad, kid.getId(), award(kid, PointEntry.Type.MISSION).id());
        assertThat(card(kid, dishes, WED).status()).isEqualTo("TODO");
        missions.submit(reload(kid), dishes.getId(), WED, null);          // their own report now pays in full and counts
        assertThat(reload(kid).getBalance()).isEqualTo(10);
        assertThat(reload(kid).getStreakDays()).isEqualTo(1);
    }

    @Test void aRejectedReportPaysNothingAndIsClosedForThatDay() {
        var kid = newKid();
        var chore = mission(kid, "Chore", 10, Behaviour.Kind.DAILY, true);
        missions.reject(missions.submit(kid, chore.getId(), WED, "photo").getId(), dad, " Not done ");
        var card = card(kid, chore, WED);
        assertThat(card.status()).isEqualTo("REJECTED");
        assertThat(card.note()).isEqualTo("Not done");
        assertThat(reload(kid).getBalance()).isZero();
        assertThatThrownBy(() -> missions.submit(kid, chore.getId(), WED, "photo")).hasMessageContaining("turned down");
        at(WED.plusDays(1), 10, 0);
        assertThat(card(kid, chore, WED.plusDays(1)).status()).isEqualTo("TODO");

        missions.logForKid(dad, kid, chore.getId(), WED);                 // changed their mind
        assertThat(card(kid, chore, WED).status()).isEqualTo("APPROVED");
        assertThat(card(kid, chore, WED).note()).isNull();
    }

    @Test void rejectingAWeeklyMissionLeavesTheRestOfTheWeekOpen() {
        var kid = newKid();
        var room = mission(kid, "Tidy room", 30, Behaviour.Kind.WEEKLY, true);
        at(TUE, 17, 0);
        missions.reject(missions.submit(kid, room.getId(), TUE, "photo").getId(), dad, null);
        assertThat(card(kid, room, TUE).status()).isEqualTo("REJECTED");
        at(WED, 17, 0);
        assertThat(card(kid, room, WED).status()).isEqualTo("TODO");
        missions.approve(missions.submit(kid, room.getId(), WED, "photo").getId(), dad, 0);
        assertThat(reload(kid).getBalance()).isEqualTo(30);
    }

    @Test void aDescriptionReachesTheKidsCard() {
        var kid = newKid();
        var room = behaviours.create(dad, kid, new BehaviourService.Input("Tidy room", " Floor clear, bed made.\nClothes away. ", 10, Behaviour.Kind.DAILY, false, null, null, null, true));
        assertThat(card(kid, room, WED).description()).isEqualTo("Floor clear, bed made.\nClothes away.");
        assertThatThrownBy(() -> behaviours.create(dad, kid, new BehaviourService.Input("Long", "x".repeat(501), 10, Behaviour.Kind.DAILY, false, null, null, null, true)))
                .hasMessageContaining("500 characters");
    }

    @Test void aMissionShowsFromItsStartDateThroughItsEndDate() {
        var kid = newKid();
        var b = behaviours.create(dad, kid, new BehaviourService.Input("Holiday reading", null, 10, Behaviour.Kind.DAILY, false, null, TUE, WED, true));
        assertThat(shows(kid, b, MON)).isFalse();
        assertThat(shows(kid, b, TUE)).isTrue();
        assertThat(shows(kid, b, WED)).isTrue();
        assertThat(shows(kid, b, WED.plusDays(1))).isFalse();
        at(WED.plusDays(1), 10, 0);
        assertThatThrownBy(() -> missions.submit(kid, b.getId(), WED.plusDays(1), null)).hasMessageContaining("not available");
        missions.submit(kid, b.getId(), WED, null);                       // its last day can still be reported late
        assertThatThrownBy(() -> behaviours.create(dad, kid, new BehaviourService.Input("Backwards", null, 10, Behaviour.Kind.DAILY, false, null, WED, TUE, true)))
                .hasMessageContaining("before the start");
    }

    private boolean shows(Kid kid, Behaviour b, LocalDate date) {
        return missions.cardsFor(kid, date).stream().anyMatch(c -> c.behaviourId().equals(b.getId()));
    }
    private UndoService.Award award(Kid kid, PointEntry.Type type) {
        return undo.recentAwards(kid).stream().filter(a -> a.type() == type && !a.undone()).findFirst().orElseThrow();
    }
    private long remindersTo(Kid... targets) {
        var ids = java.util.Arrays.stream(targets).map(Kid::getId).toList();
        return events.stream(PushRequested.class).filter(e -> ids.contains(e.ownerId()) && e.title().contains("still open")).count();
    }

    private Kid newKid() { return kidService.create(dad.getHouseholdId(), "K" + System.nanoTime() % 100000, "AIRSOFT"); }
    private Kid reload(Kid kid) { return kids.findById(kid.getId()).orElseThrow(); }
    private Behaviour mission(Kid kid, String title, int points, Behaviour.Kind kind, boolean photo) {
        return behaviours.create(dad, kid, new BehaviourService.Input(title, null, points, kind, photo, null, null, null, true));
    }
    private MissionService.MissionCard card(Kid kid, Behaviour b, LocalDate date) {
        return missions.cardsFor(kid, date).stream().filter(c -> c.behaviourId().equals(b.getId())).findFirst().orElseThrow();
    }
    private void at(LocalDate date, int hour, int minute) { clock.set(LocalDateTime.of(date, java.time.LocalTime.of(hour, minute)).atZone(SAST).toInstant()); }

    static class MutableClock extends Clock {
        private Instant now = Instant.now();
        void set(Instant i) { now = i; }
        @Override public ZoneId getZone() { return ZoneId.of("UTC"); }
        @Override public Clock withZone(ZoneId zone) { var self = this; return new Clock() {
            @Override public ZoneId getZone() { return zone; }
            @Override public Clock withZone(ZoneId z) { return self.withZone(z); }
            @Override public Instant instant() { return self.now; }
        }; }
        @Override public Instant instant() { return now; }
    }
}
