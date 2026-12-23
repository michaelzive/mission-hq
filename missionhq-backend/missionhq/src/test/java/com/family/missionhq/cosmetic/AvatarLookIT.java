package com.family.missionhq.cosmetic;

import com.family.missionhq.common.DomainException;
import com.family.missionhq.cosmetic.CosmeticService.Look;
import com.family.missionhq.kid.KidRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.test.context.ActiveProfiles;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The 3D character sits beside the classic avatar without disturbing it. Requires Docker. */
@SpringBootTest @Testcontainers @ActiveProfiles("dev")
class AvatarLookIT {
    @Container @ServiceConnection
    static PostgreSQLContainer<?> pg = new PostgreSQLContainer<>("postgres:16-alpine");

    @Autowired CosmeticService cosmetics;
    @Autowired KidRepository kids;

    @Test void aLookIsSavedAndClearedWithoutTouchingTheClassicAvatar() {
        var kid = kids.findById(1L).orElseThrow();
        cosmetics.setColour(kid, 3);
        assertThat(cosmetics.avatar(kid).look()).isNull();

        var look = new Look("space-explorer", 4, null, 0);
        assertThat(cosmetics.setLook(kid, look).look()).isEqualTo(look);
        assertThat(cosmetics.avatar(kid).look()).isEqualTo(look);
        assertThat(cosmetics.avatar(kid).colour()).isEqualTo(3);

        cosmetics.setLook(kid, new Look(null, null, null, null));
        assertThat(cosmetics.avatar(kid).look()).isNull();
        assertThat(cosmetics.avatar(kid).colour()).isEqualTo(3);
    }

    @Test void nonsenseIsRejected() {
        var kid = kids.findById(2L).orElseThrow();
        assertThatThrownBy(() -> cosmetics.setLook(kid, new Look("../secrets", null, null, null))).isInstanceOf(DomainException.class);
        assertThatThrownBy(() -> cosmetics.setLook(kid, new Look("space-explorer", 8, null, null))).isInstanceOf(DomainException.class);
        assertThat(cosmetics.avatar(kid).look()).isNull();
    }
}
