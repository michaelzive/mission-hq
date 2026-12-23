package com.family.missionhq.mission;

import com.family.missionhq.celebration.Celebration;
import com.family.missionhq.celebration.CelebrationService;
import com.family.missionhq.common.DomainException;
import com.family.missionhq.household.Parent;
import com.family.missionhq.kid.Kid;
import com.family.missionhq.kid.KidRepository;
import com.family.missionhq.ledger.LedgerService;
import com.family.missionhq.ledger.PointEntry;
import com.family.missionhq.ledger.PointEntryRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

/** Parents taking back points given by mistake: a bonus, a streak bonus or a whole mission approval. The kid isn't told. */
@Service @RequiredArgsConstructor
public class UndoService {
    private final PointEntryRepository entries;
    private final KidRepository kids;
    private final LedgerService ledger;
    private final MissionService missions;
    private final CelebrationService celebrations;

    public record Award(Long id, int points, PointEntry.Type type, String reason, Instant createdAt, boolean undone) {}

    /** The kid's latest awards, newest first. */
    @Transactional(readOnly = true)
    public List<Award> recentAwards(Kid kid) {
        var recent = entries.findTop20ByKidIdAndTypeInOrderByCreatedAtDescIdDesc(kid.getId(), PointEntry.AWARDS);
        var undone = entries.findByReversesIdIn(recent.stream().map(PointEntry::getId).toList()).stream()
                .map(PointEntry::getReversesId).collect(Collectors.toSet());
        return recent.stream().map(e -> new Award(e.getId(), e.getPoints(), e.getType(), e.getReason(), e.getCreatedAt(), undone.contains(e.getId()))).toList();
    }

    /** Undoing a mission also takes back the extra bonus given with it, so approving it again can't pay that twice. */
    @Transactional
    public void undo(Parent parent, Long kidId, Long entryId) {
        var kid = kids.findById(kidId).filter(k -> k.getHouseholdId().equals(parent.getHouseholdId())).orElseThrow(() -> DomainException.notFound("kid"));
        var entry = entries.findById(entryId).filter(e -> e.getKidId().equals(kidId)).orElseThrow(() -> DomainException.notFound("points"));
        reverse(kid, entry, parent);
        if (entry.getType() != PointEntry.Type.MISSION) return;
        entries.findByTypeInAndRefId(Set.of(PointEntry.Type.BONUS), entry.getRefId()).stream()
                .filter(e -> !entries.existsByReversesId(e.getId()))
                .forEach(e -> reverse(kid, e, parent));
        missions.reopen(kid, entry.getRefId());
    }

    private void reverse(Kid kid, PointEntry e, Parent parent) {
        ledger.reverse(kid, e, parent.getId());
        switch (e.getType()) {
            case MISSION -> celebrations.withdrawMission(kid, e.getRefId());
            case STREAK_BONUS -> celebrations.withdraw(kid, Celebration.Type.STREAK, e.getPoints(), e.getReason());
            default -> celebrations.withdraw(kid, Celebration.Type.BONUS, e.getPoints(), e.getReason());
        }
    }
}
