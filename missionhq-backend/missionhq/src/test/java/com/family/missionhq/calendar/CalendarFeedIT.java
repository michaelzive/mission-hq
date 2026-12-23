package com.family.missionhq.calendar;

import com.family.missionhq.household.Household;
import com.family.missionhq.household.HouseholdRepository;
import com.family.missionhq.household.Parent;
import com.family.missionhq.household.ParentRepository;
import com.family.missionhq.kid.Kid;
import com.family.missionhq.kid.KidService;
import com.family.missionhq.mission.Behaviour;
import com.family.missionhq.mission.BehaviourService;
import com.family.missionhq.mission.MissionService;
import com.family.missionhq.security.ParentPrincipal;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Calendar links over HTTP: who may manage them, and what a calendar app gets. Requires Docker. */
@SpringBootTest @AutoConfigureMockMvc @Testcontainers @ActiveProfiles("dev")
class CalendarFeedIT {
    @Container @ServiceConnection
    static PostgreSQLContainer<?> pg = new PostgreSQLContainer<>("postgres:16-alpine");

    /** 23:00 on Tuesday in UTC is already Wednesday 7 October for a family in Johannesburg. */
    static final LocalDate WED = LocalDate.of(2026, 10, 7);
    @TestConfiguration static class Clocks {
        @Bean @Primary Clock testClock() { return Clock.fixed(Instant.parse("2026-10-06T23:00:00Z"), ZoneOffset.UTC); }
    }

    @Autowired MockMvc mvc;
    @Autowired HouseholdRepository households;
    @Autowired ParentRepository parents;
    @Autowired KidService kidService;
    @Autowired BehaviourService behaviours;
    @Autowired MissionService missions;

    Parent parent;
    Kid kid;

    @BeforeEach void setup() {
        parent = newParent();
        kid = kidService.create(parent.getHouseholdId(), "Rookie", "HERO");
    }

    @Test void aLinkIsCreatedOnceWorksWithoutSignInAndStopsWhenRemoved() throws Exception {
        assertThat(link(get(url()))).isNull();
        var path = link(post(url()));
        assertThat(link(post(url()))).isEqualTo(path);
        assertThat(link(get(url()))).isEqualTo(path);

        mvc.perform(get("/api/v1" + path)).andExpect(status().isOk())
                .andExpect(content().contentType("text/calendar;charset=UTF-8"))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("X-WR-CALNAME:Rookie's missions")));

        mvc.perform(delete(url()).with(user(principal(parent)))).andExpect(status().isOk());
        mvc.perform(get("/api/v1" + path)).andExpect(status().isNotFound());
        assertThat(link(post(url()))).isNotEqualTo(path);
    }

    @Test void onlyTheKidsOwnParentsCanManageTheLink() throws Exception {
        link(post(url()));
        var stranger = user(principal(newParent()));
        mvc.perform(get(url()).with(stranger)).andExpect(status().isNotFound());
        mvc.perform(post(url()).with(stranger)).andExpect(status().isNotFound());
        mvc.perform(delete(url()).with(stranger)).andExpect(status().isNotFound());
        mvc.perform(get(url())).andExpect(status().isUnauthorized());
        assertThat(link(get(url()))).isNotNull();
    }

    @Test void dailyMissionsGetADayEachInsideTheirDatesAndOtherKidsMissionsStayOut() throws Exception {
        var other = kidService.create(parent.getHouseholdId(), "Other", "HERO");
        mission(null, "Open ended", Behaviour.Kind.DAILY, false, null, null, null);
        mission(kid, "Three days", Behaviour.Kind.DAILY, false, null, WED.minusDays(2), WED.plusDays(2));
        mission(other, "Not mine", Behaviour.Kind.DAILY, false, null, null, null);
        var ics = feed();

        assertThat(ics.split("SUMMARY:Open ended · 10 pts", -1)).hasSize(CalendarFeedService.DAYS_AHEAD + 1);
        assertThat(ics.split("SUMMARY:Three days", -1)).hasSize(3 + 1);
        assertThat(ics).contains("DTSTART;VALUE=DATE:20261007").doesNotContain("DTSTART;VALUE=DATE:20261006", "Not mine");
    }

    @Test void aWeeklyMissionIsOneBarPerWeekClippedToItsDates() throws Exception {
        mission(kid, "Clean room", Behaviour.Kind.WEEKLY, false, null, null, WED.plusDays(8));   // ends Thursday next week
        var ics = feed();
        assertThat(ics.split("SUMMARY:Clean room", -1)).hasSize(2 + 1);
        assertThat(ics).contains("DTSTART;VALUE=DATE:20261005\r\nDTEND;VALUE=DATE:20261012", "DTSTART;VALUE=DATE:20261012\r\nDTEND;VALUE=DATE:20261016");
    }

    @Test void aBonusMissionStaysHiddenUntilItsDate() throws Exception {
        mission(kid, "Surprise", Behaviour.Kind.BONUS, false, WED.plusDays(1), null, null);
        mission(kid, "Today only", Behaviour.Kind.BONUS, false, WED, null, null);
        assertThat(feed()).contains("SUMMARY:Today only").doesNotContain("Surprise");
    }

    @Test void reportedMissionsShowWhereTheyStandAndTurnedDownOnesDropOffForTheDay() throws Exception {
        var bed = mission(kid, "Make bed", Behaviour.Kind.DAILY, false, null, null, null);
        var dishes = mission(kid, "Dishes", Behaviour.Kind.DAILY, true, null, null, null);
        var homework = mission(kid, "Homework", Behaviour.Kind.DAILY, true, null, null, null);
        var room = mission(kid, "Clean room", Behaviour.Kind.WEEKLY, false, null, null, null);
        missions.submit(kid, bed.getId(), WED, null);
        missions.submit(kid, dishes.getId(), WED, "photo");
        missions.reject(missions.submit(kid, homework.getId(), WED, "photo").getId(), parent, "no");
        missions.submit(kid, room.getId(), WED, null);
        var ics = feed();

        assertThat(ics.split("SUMMARY:✓ Make bed\r\n", -1)).hasSize(2);
        assertThat(ics.split("SUMMARY:Dishes · waiting for OK\r\n", -1)).hasSize(2);
        assertThat(ics.split("SUMMARY:Homework", -1)).hasSize(CalendarFeedService.DAYS_AHEAD);   // every day but today
        assertThat(ics.split("SUMMARY:✓ Clean room\r\n", -1)).hasSize(2);                        // this week, not the next ones
    }

    private String url() { return "/api/v1/kids/" + kid.getId() + "/calendar-link"; }

    private String link(org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder req) throws Exception {
        var body = mvc.perform(req.with(user(principal(parent)))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.path");
    }

    private String feed() throws Exception {
        return mvc.perform(get("/api/v1" + link(post(url())))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    private static ParentPrincipal principal(Parent p) { return new ParentPrincipal(p.getId(), p.getHouseholdId(), p.getEmail(), p.getPasswordHash()); }

    private Behaviour mission(Kid kid, String title, Behaviour.Kind kind, boolean photo, LocalDate bonus, LocalDate from, LocalDate to) {
        return behaviours.create(parent, kid, new BehaviourService.Input(title, null, 10, kind, photo, bonus, from, to, true));
    }

    private Parent newParent() {
        var hh = new Household(); hh.setName("Family"); households.save(hh);
        var p = new Parent(); p.setHouseholdId(hh.getId()); p.setName("P"); p.setEmail("cal-" + hh.getId() + "@example.com"); p.setPasswordHash("x");
        return parents.save(p);
    }
}
