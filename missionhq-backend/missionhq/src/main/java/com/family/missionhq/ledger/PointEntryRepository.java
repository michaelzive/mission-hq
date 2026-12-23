package com.family.missionhq.ledger;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.Collection;
import java.util.List;

public interface PointEntryRepository extends JpaRepository<PointEntry, Long> {
    List<PointEntry> findByKidIdOrderByCreatedAtDesc(Long kidId);
    List<PointEntry> findTop20ByKidIdAndTypeInOrderByCreatedAtDescIdDesc(Long kidId, Collection<PointEntry.Type> types);
    List<PointEntry> findByTypeInAndRefId(Collection<PointEntry.Type> types, Long refId);
    List<PointEntry> findByReversesIdIn(Collection<Long> ids);
    boolean existsByReversesId(Long id);

    @Query("select coalesce(sum(p.points),0) from PointEntry p where p.kidId = :kidId")
    int balanceOf(Long kidId);

    /** Everything ever earned: spending doesn't lower it, corrections do. */
    @Query("select coalesce(sum(p.points),0) from PointEntry p where p.kidId = :kidId and (p.points > 0 or p.type = 'CORRECTION')")
    int lifetimeOf(Long kidId);

    @Query("select coalesce(sum(p.points),0) from PointEntry p join Kid k on k.id = p.kidId where k.householdId = :householdId and (p.points > 0 or p.type = 'CORRECTION')")
    int householdLifetime(Long householdId);
}
