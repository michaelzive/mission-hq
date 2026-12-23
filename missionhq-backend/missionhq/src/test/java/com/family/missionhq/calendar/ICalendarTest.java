package com.family.missionhq.calendar;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class ICalendarTest {
    @Test void escapesTextSoATitleCannotBreakOutOfItsLine() {
        assertThat(ICalendar.escape("a, b; c\\d\r\nEND:VEVENT\u0007")).isEqualTo("a\\, b\\; c\\\\d\\nEND:VEVENT");
    }

    @Test void foldsLongLinesByOctetsWithoutSplittingCharacters() {
        var title = "Tidy 🧹 é ".repeat(20).trim();
        var day = LocalDate.of(2026, 10, 7);
        var ics = ICalendar.write("X", Instant.EPOCH, List.of(new ICalendar.Event("u", day, day, title, "d")));

        assertThat(ics.split("\r\n")).allSatisfy(l -> assertThat(l.getBytes(StandardCharsets.UTF_8).length).isLessThanOrEqualTo(75));
        assertThat(ics.replace("\r\n ", "")).contains("SUMMARY:" + title + "\r\n");
        assertThat(ics).contains("DTSTART;VALUE=DATE:20261007\r\n", "DTEND;VALUE=DATE:20261008\r\n");
    }
}
