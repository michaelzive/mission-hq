// Mirrors the Spring Boot DTOs. Regenerate from OpenAPI once springdoc is wired in.
export type ThemeCode = 'AIRSOFT' | 'HERO';
export type MissionStatus = 'TODO' | 'PENDING' | 'APPROVED' | 'REJECTED';
export type CelebrationType =
  | 'MISSION_APPROVED' | 'BONUS' | 'STREAK' | 'RANK_UP' | 'REDEEMED' | 'SQUAD_MILESTONE' | 'SIBLING_RANK_UP' | 'HIGH_FIVE';

export interface RankView { name: string; ordinal: number; nextName: string | null; pointsToNext: number | null; }
export interface TermGoal { rewardId: number; name: string; target: number; progress: number; }
export interface MeView {
  id: number; callsign: string; themeCode: ThemeCode; balance: number; lifetimeEarned: number; streakDays: number;
  /** This week's one missed-day freeze is still unspent. */
  streakFreezeReady: boolean;
  rank: RankView; termGoal: TermGoal | null; pointsPerCurrencyUnit: number; avatar: AvatarView;
}
/**
 * forMe: directed at this kid alone rather than everyone in the household. weekly: done once per Monday-Sunday week.
 * loggedByParent/pointsAwarded: an APPROVED card a parent logged, which paid less than reporting it yourself.
 * note: why a REJECTED one was turned down, if the parent said.
 * requiresPhoto false: the kid's word is enough, and the report is approved on the spot.
 */
export interface MissionCard {
  behaviourId: number; title: string; description: string | null; points: number; bonus: boolean; weekly: boolean; requiresPhoto: boolean; status: MissionStatus; forMe: boolean;
  loggedByParent: boolean; pointsAwarded: number | null; note: string | null;
}
/** Yesterday's unreported missions while they can still be reported (until is local "HH:mm:ss"); date null once the window closes. */
export interface LateMissions { date: string | null; until: string | null; missions: MissionCard[]; }
export interface Celebration { id: number; kidId: number; type: CelebrationType; points: number | null; refId: number | null; payload: string | null; }
export interface PairResponse { deviceToken: string; kidId: number; callsign: string; themeCode: ThemeCode; }
export interface SubmitResponse { completionId: number; status: string; }
export interface UploadTicket { key: string; url: string; method: string; headers: Record<string, string>; }

// ---- parent side ----
/** parent false = signed in but not in a household yet (needs an invite); admin = may invite new families. */
export interface AuthMe { parent: boolean; email: string; emailVerified: boolean; admin: boolean; }
export interface ParentMember { id: number; name: string; email: string | null; you: boolean; }
export interface ParentInviteView { id: number; invitedBy: string; createdAt: string; expiresAt: string; }
/** token is only returned at creation; the backend keeps just its hash. */
export interface CreatedInvite { id: number; token: string; expiresAt: string; }
export type InviteStatus = 'OPEN' | 'EXPIRED' | 'USED' | 'CANCELLED';
/** PARENT joins the inviter's household; FAMILY starts a new one. */
export type InviteKind = 'PARENT' | 'FAMILY';
export interface InvitePreview { invitedBy: string; status: InviteStatus; kind: InviteKind; }
export type RewardCategory = 'GEAR' | 'GAME_TIME' | 'OUTING' | 'TREAT' | 'OTHER';
export interface PendingMission { completionId: number; kidId: number; callsign: string; title: string; points: number; photoKey: string | null; photoUrl: string | null; submittedAt: string; missionDate: string; }
export interface PendingReward { rewardId: number; kidId: number; callsign: string; name: string; category: RewardCategory; estimatedCost: number | null; suggestedPrice: number; }
export interface ApprovalQueue { missions: PendingMission[]; rewards: PendingReward[]; }
/** reminderTime: local "HH:mm:ss" of the evening push to kids with missions left, null = off. parentLogPercent: share paid when a parent logs a mission. */
export interface Household {
  id: number; name: string; pointsPerCurrencyUnit: number; currency: string; seasonName: string;
  timezone: string; reminderTime: string | null; parentLogPercent: number;
}
export type HouseholdSettings = Pick<Household, 'timezone' | 'reminderTime' | 'parentLogPercent'>;
export interface KidSummary { id: number; callsign: string; themeCode: ThemeCode; balance: number; lifetimeEarned: number; streakDays: number; rankName: string; }
/** Points a kid was given lately. undone: a parent took them back. */
export interface Award { id: number; points: number; type: 'MISSION' | 'BONUS' | 'STREAK_BONUS'; reason: string | null; createdAt: string; undone: boolean; }
/** path is relative to the API base URL; null = no link yet. */
export interface CalendarLink { path: string | null; }
export interface KidInput { callsign: string; themeCode: ThemeCode; }
export const THEME_CODES: ThemeCode[] = ['AIRSOFT', 'HERO'];
export type BehaviourKind = 'DAILY' | 'WEEKLY' | 'BONUS';
/** kidId/callsign are null for a mission every kid sees. startDate/endDate: first and last day it shows, null = open-ended; unused by BONUS. */
export interface Behaviour { id: number; kidId: number | null; callsign: string | null; title: string; description: string | null; points: number; kind: BehaviourKind; requiresPhoto: boolean; bonusDate: string | null; startDate: string | null; endDate: string | null; active: boolean; }
/** kidId null = every kid in the household. */
export type BehaviourInput = Omit<Behaviour, 'id' | 'callsign'>;
export const REWARD_CATEGORIES: RewardCategory[] = ['GEAR', 'GAME_TIME', 'OUTING', 'TREAT', 'OTHER'];
/** kidId/callsign are null for a reward in everyone's shop. */
export interface RewardAdmin { id: number; kidId: number | null; callsign: string | null; name: string; category: RewardCategory; price: number | null; tier: number | null; status: RewardStatus; suggestedByKid: boolean; termGoal: boolean; repeatable: boolean; }
/** kidId null = everyone's shop. */
export interface RewardAdminInput { kidId: number | null; name: string; category: RewardCategory; price: number; termGoal: boolean; repeatable: boolean; retired: boolean; }
export interface OpenRedemption { id: number; kidId: number; callsign: string; rewardName: string; pricePaid: number; redeemedAt: string; }

// ---- shop ----
export type RewardStatus = 'PENDING' | 'ACTIVE' | 'DECLINED' | 'RETIRED';
export interface Reward {
  id: number; kidId: number | null; name: string; category: RewardCategory; estimatedCost: number | null;
  price: number | null; tier: number | null; status: RewardStatus; suggestedByKid: boolean; manualPrice: boolean; termGoal: boolean; repeatable: boolean;
}
export interface RedeemResponse { redemptionId: number; pricePaid: number; }

// ---- avatar & cosmetics ----
export type Slot = 'headgear' | 'eyes' | 'body' | 'back' | 'background' | 'title';
export type CosmeticState = 'OWNED' | 'BUYABLE' | 'LOCKED';
/** The 3D character and its colours, as swatch indexes; a null colour keeps the character's original paint. */
export interface AvatarLook { character: string | null; main: number | null; trim: number | null; accent: number | null; }
/** look: null while the kid uses the classic drawn avatar. */
export interface AvatarView { colour: number; slots: Partial<Record<Slot, string>>; look?: AvatarLook | null; }
export interface CosmeticItem { id: number; slot: Slot; name: string; assetKey: string; price: number; unlockRankOrdinal: number; state: CosmeticState; equipped: boolean; }

// ---- squad ----
export interface SquadProgress { id: number; name: string; target: number; progress: number; percent: number; }
export interface Sibling { id: number; callsign: string; rankName: string; themeCode: ThemeCode; avatar: AvatarView; contributionPercent: number; }
export interface SquadView { goal: SquadProgress | null; myContribution: number; siblings: Sibling[]; }
