package com.family.missionhq.ledger;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;
import java.util.Set;

/** Append-only. Never updated or deleted; corrections are new rows. */
@Entity @Getter @Setter
public class PointEntry {
    public enum Type { MISSION, BONUS, STREAK_BONUS, REDEMPTION, CORRECTION }
    /** The types that give a kid points, so the ones a parent can undo. */
    public static final Set<Type> AWARDS = Set.of(Type.MISSION, Type.BONUS, Type.STREAK_BONUS);
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id;
    private Long kidId;
    private int points;
    @Enumerated(EnumType.STRING) private Type type;
    private Long refId;
    /** On a CORRECTION that undoes an earlier award: the entry it cancels. */
    private Long reversesId;
    private String reason;
    private Instant createdAt = Instant.now();
    private Long createdBy;
}
