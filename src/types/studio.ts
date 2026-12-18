import type { AiPersonaConfig } from './ai';

export type PackageCategory =
  | 'solo'
  | 'duo_squad'
  | 'school_yearbook'
  | 'sport_action'
  | 'photo_reels';

export interface PhotoPackage {
  id: string;
  category: PackageCategory;
  categoryLabel: string;
  name: string;
  badge?: string;
  duration: string;
  retouchCount: number;
  price: number;
  isPerStudent?: boolean;
  minTotal?: number;
  minStudents?: number;
  maxStudents?: number;
  includesReels?: boolean;
  description: string;
  seasonalOnly?: SeasonId;
  enabled?: boolean;
  defaultLocation?: string;
  defaultMapUrl?: string;
}

export interface AddonItem {
  id: string;
  name: string;
  price: number;
  unitLabel: string;
  type: 'toggle' | 'quantity' | 'distance';
  maxQty?: number;
  description: string;
  enabled?: boolean;
}

export type SeasonId =
  | 'default'
  | 'tet'
  | 'valentine'
  | 'womens_day'
  | 'yearbook'
  | 'teachers_day'
  | 'christmas';

export interface SeasonThemeTokens {
  bgCanvas: string;
  bgSurface: string;
  bgSubtle: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  accentSeason: string;
  accentSoft: string;
  accentOn: string;
  motifLabel: string;
}

export interface SeasonalCampaign {
  id: SeasonId;
  name: string;
  shortName: string;
  enabled: boolean;
  startMonthDay: string; // MM-DD
  endMonthDay: string;   // MM-DD
  kicker: string;
  headline: string;
  subheadline: string;
  bannerText: string;
  promoCode: string;
  promoLabel: string;
  discountType: 'percent' | 'fixed' | 'free_addon';
  discountValue: number; // percent (0-100) or VND amount
  freeAddonId?: string;
  minOrder: number;
  featuredPackageIds: string[];
  seasonalBonusNote: string;
  heroImage: string;
  theme: SeasonThemeTokens;
}

export interface CustomPromoCode {
  id: string;
  code: string;
  label: string;
  discountType: 'percent' | 'fixed' | 'free_addon';
  discountValue: number;
  freeAddonId?: string;
  minOrder: number;
  enabled: boolean;
  expiresAt?: string; // YYYY-MM-DD optional
  note?: string;
}

export interface StudioHighlight {
  kicker: string;
  title: string;
  subtitle: string;
}

export interface UiUxConfig {
  themeMode: 'light' | 'dark';
  borderRadius: 'sharp' | 'balanced' | 'soft';
  spacingDensity: 'compact' | 'comfortable' | 'airy';
  heroLayout: 'split' | 'reversed' | 'centered';
  buttonStyle: 'solid' | 'outline' | 'pill';
  fontScale: 'sm' | 'md' | 'lg';
  accentOverride: string;
  stickyNavbar: boolean;
  showHighlightsStrip: boolean;
  showProcessFaq: boolean;
  showMobileQuickBar: boolean;
  showAiWidget: boolean;
  aiWidgetPosition: 'right' | 'left';
  aiGreetingOverride: string;
  aiQuickPrompts: string[];
  announcementEnabled: boolean;
  announcementText: string;
  reducedMotion: boolean;
}

export interface SiteContent {
  brandName: string;
  brandSubtitle: string;
  logoUrl: string;
  zaloPhone: string;
  zaloUrl: string;
  tiktokHandle: string;
  tiktokUrl: string;
  region: string;
  cameraGear: string;
  heroCoverUrl: string;
  heroCaption: string;
  portfolioHeading: string;
  portfolioSubheading: string;
  beforeAfterTitle: string;
  beforeAfterSubtitle: string;
  beforeAfterExif: string;
  beforeAfterRawUrl: string;
  beforeAfterRetouchUrl: string;
  aboutKicker: string;
  aboutTitle: string;
  aboutBody: string;
  bookingTermsNote: string;
  highlights: StudioHighlight[];
  showSeasonalBanner?: boolean;
  showPortfolio?: boolean;
  bookingPaused?: boolean;
  bookingPausedMessage?: string;
  heroHeadingFont?: 'editorial' | 'sans';
  heroHeadingSize?: 'compact' | 'default' | 'large';
  heroPrimaryCta?: string;
  heroSecondaryCta?: string;
  heroPlateTopRight?: string;
  heroPlateBottomLeft?: string;
  pricingHeading?: string;
  uiUx?: UiUxConfig;
}

export type TimeSlotId = 'morning' | 'afternoon' | 'evening';

export interface TimeSlotDef {
  id: TimeSlotId;
  label: string;
  timeRange: string;
}

export interface WeeklyScheduleRule {
  // 0 = Sunday, 1 = Monday, ... 6 = Saturday
  [dayOfWeek: number]: TimeSlotId[];
}

export interface ScheduleProfile {
  id: string;
  name: string;
  academicYear: string;
  description: string;
  weeklySlots: WeeklyScheduleRule;
}

export interface DateOverride {
  date: string; // YYYY-MM-DD
  mode: 'closed' | 'custom' | 'open_all';
  reason: string;
  enabledSlots: TimeSlotId[];
}

export interface BankConfig {
  bankId: string;
  bankName: string;
  bankAccount: string;
  bankAccountName: string;
  qrImageUrl?: string;
}

export interface StudioSettings {
  bank: BankConfig;
  seasonMode: 'auto' | 'manual';
  manualSeasonId: SeasonId;
  activeProfileId: string;
  scheduleProfiles: ScheduleProfile[];
  aiPersona?: AiPersonaConfig;
}

export type BookingStatus =
  | 'pending'
  | 'deposited'
  | 'shot'
  | 'selecting'
  | 'retouching'
  | 'delivered'
  | 'cancelled';

export interface BookedSlot {
  bookingCode: string;
  date: string;
  slotId: TimeSlotId;
  status: BookingStatus;
  ownerUid: string;
}

export interface QuoteInput {
  pkg: PhotoPackage;
  studentCount: number;
  selectedAddonToggles: string[];
  addonQuantities: Record<string, number>;
  distanceTier: 'none' | 'mid' | 'far';
  promoCodeInput: string;
  activeCampaign: SeasonalCampaign;
  allCampaigns: SeasonalCampaign[];
  customPromos?: CustomPromoCode[];
  addons?: AddonItem[];
}

export interface QuoteBreakdown {
  basePrice: number;
  addonsTotal: number;
  subtotal: number;
  discountAmount: number;
  appliedPromoCode: string | null;
  appliedPromoLabel: string | null;
  freeAddonName: string | null;
  totalAmount: number;
  depositAmount: number;
  remainingAmount: number;
  totalRetouchQuota: number;
  upsellHint: string | null;
}

export interface BookingRecord {
  bookingCode: string;
  ownerUid: string;
  customerName: string;
  customerPhone: string;
  location: string;
  date: string;
  slotId: TimeSlotId;
  slotLabel: string;
  packageId: string;
  packageName: string;
  addonSummary: string[];
  promoCode: string;
  discountAmount: number;
  seasonId: SeasonId;
  peopleCount: number;
  notes: string;
  paymentMethod: 'vietqr' | 'zalo_hold';
  bankRef: string;
  totalAmount: number;
  depositAmount: number;
  paidAmount: number;
  status: BookingStatus;
  allowPortfolio: boolean;
  galleryPin: string;
  retouchQuota: number;
  createdAtIso: string;
  confirmedAtIso?: string;
  rootFolderId?: string;
  rawFolderId?: string;
  retouchFolderId?: string;
  driveFolderUrl?: string;
}

export type RetouchTier = 'basic' | 'beauty_pro';
export type DrivePhotoKind = 'raw' | 'retouch';

export interface GalleryPhoto {
  id: string;
  filename: string;
  rawFilename: string;
  previewUrl: string;
  finalUrl: string;
  selected: boolean;
  tier: RetouchTier;
  tags: string[];
  note: string;
  driveFileId?: string;
  folderType?: DrivePhotoKind;
  mimeType?: string;
  sizeBytes?: number;
  uploadedAtIso?: string;
}

export interface GalleryRecord {
  bookingCode: string;
  ownerUid: string;
  customerName: string;
  packageName: string;
  pin: string;
  driveFolderUrl: string;
  rootFolderId?: string;
  rawFolderId?: string;
  retouchFolderId?: string;
  retouchQuota: number;
  selectionLocked: boolean;
  balancePaid: boolean;
  balanceAmount: number;
  photos: GalleryPhoto[];
  updatedAtIso: string;
  /** Ephemeral RAM-only AES-256-GCM session key for decrypting unpaid encrypted proofs (never persisted). */
  previewCryptoKey?: string;
}

export interface PortfolioItem {
  id: string;
  title: string;
  category: PackageCategory;
  categoryLabel: string;
  exif: string;
  location: string;
  imageUrl: string;
  aspect: 'portrait' | 'landscape';
  sortOrder?: number;
}

export type ChatSenderRole = 'customer' | 'admin';
export type ChatThreadStatus = 'open' | 'resolved';

export interface ChatThread {
  threadId: string;
  customerName: string;
  customerPhone: string;
  bookingCode: string;
  status: ChatThreadStatus;
  lastMessage: string;
  lastMessageAtIso: string;
  unreadByAdmin: number;
  unreadByCustomer: number;
  createdAtIso: string;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  sender: ChatSenderRole;
  senderName: string;
  text: string;
  createdAtIso: string;
}

