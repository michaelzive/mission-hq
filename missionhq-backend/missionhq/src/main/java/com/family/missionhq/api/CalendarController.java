package com.family.missionhq.api;

import com.family.missionhq.calendar.CalendarFeedService;
import com.family.missionhq.security.CurrentParent;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;

/** Parents manage each kid's calendar link; calendar apps fetch the calendar itself with nothing but the link. */
@RestController @RequestMapping("/api/v1") @RequiredArgsConstructor
public class CalendarController {
    private static final MediaType ICS = new MediaType("text", "calendar", StandardCharsets.UTF_8);
    private final CurrentParent current;
    private final CalendarFeedService feeds;

    /** {@code path} is relative to the API base URL, which only the parent app knows; null = no link yet. */
    public record CalendarLink(String path) {
        static CalendarLink of(String token) { return new CalendarLink(token == null ? null : "/calendar/" + token + ".ics"); }
    }

    @GetMapping("/kids/{id}/calendar-link")
    public CalendarLink link(@PathVariable Long id) { return CalendarLink.of(feeds.token(current.kid(id)).orElse(null)); }

    @PostMapping("/kids/{id}/calendar-link")
    public CalendarLink create(@PathVariable Long id) { return CalendarLink.of(feeds.create(current.kid(id))); }

    @DeleteMapping("/kids/{id}/calendar-link")
    public void remove(@PathVariable Long id) { feeds.remove(current.kid(id)); }

    /** Public: the token is the secret. */
    @GetMapping("/calendar/{token}.ics")
    public ResponseEntity<byte[]> feed(@PathVariable String token) {
        return ResponseEntity.ok().contentType(ICS).cacheControl(CacheControl.noCache().cachePrivate())
                .body(feeds.render(token).getBytes(StandardCharsets.UTF_8));
    }
}
