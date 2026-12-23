package com.family.missionhq.calendar;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;

/** A kid's private calendar link; no row = no link. */
@Entity @Getter @Setter
public class CalendarFeed {
    @Id private Long kidId;
    private String token;
    private Instant createdAt = Instant.now();
}
