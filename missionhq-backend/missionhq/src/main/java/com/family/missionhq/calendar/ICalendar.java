package com.family.missionhq.calendar;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.List;

/** Writes the small part of iCalendar (RFC 5545) the feed needs: a named calendar of all-day events. */
final class ICalendar {
    private static final DateTimeFormatter DATE = DateTimeFormatter.BASIC_ISO_DATE;
    private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").withZone(ZoneOffset.UTC);
    private static final int MAX_LINE_OCTETS = 75;

    /** {@code from} and {@code to} are both inclusive. {@code uid} must stay the same for the same event across fetches. */
    record Event(String uid, LocalDate from, LocalDate to, String summary, String description) {}

    private ICalendar() {}

    static String write(String name, Instant now, List<Event> events) {
        var out = new StringBuilder();
        line(out, "BEGIN:VCALENDAR");
        line(out, "VERSION:2.0");
        line(out, "PRODID:-//Mission HQ//Missions//EN");
        line(out, "CALSCALE:GREGORIAN");
        line(out, "METHOD:PUBLISH");
        line(out, "X-WR-CALNAME:" + escape(name));
        line(out, "REFRESH-INTERVAL;VALUE=DURATION:PT1H");   // a hint: each calendar app decides how often it really looks
        line(out, "X-PUBLISHED-TTL:PT1H");
        for (var e : events) {
            line(out, "BEGIN:VEVENT");
            line(out, "UID:" + e.uid());
            line(out, "DTSTAMP:" + STAMP.format(now));
            line(out, "DTSTART;VALUE=DATE:" + DATE.format(e.from()));
            line(out, "DTEND;VALUE=DATE:" + DATE.format(e.to().plusDays(1)));   // exclusive in iCalendar
            line(out, "SUMMARY:" + escape(e.summary()));
            line(out, "DESCRIPTION:" + escape(e.description()));
            line(out, "TRANSP:TRANSPARENT");
            line(out, "END:VEVENT");
        }
        line(out, "END:VCALENDAR");
        return out.toString();
    }

    static String escape(String s) {
        return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,")
                .replace("\r\n", "\n").replace('\r', '\n').replace("\n", "\\n")
                .replaceAll("\\p{Cntrl}", "");
    }

    /** Lines over 75 octets continue on the next line after a space, never splitting a character. */
    private static void line(StringBuilder out, String s) {
        int octets = 0;
        for (int i = 0; i < s.length(); ) {
            var ch = Character.toString(s.codePointAt(i));
            int size = ch.getBytes(StandardCharsets.UTF_8).length;
            if (octets + size > MAX_LINE_OCTETS) {
                out.append("\r\n ");
                octets = 1;
            }
            out.append(ch);
            octets += size;
            i += ch.length();
        }
        out.append("\r\n");
    }
}
