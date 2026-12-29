import {
  collection,
  deleteDoc,
  doc,
  DocumentData,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  QueryDocumentSnapshot,
  QuerySnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ADDONS,
  DEFAULT_BANK_QR_IMAGE,
  DEFAULT_CUSTOM_PROMOS,
  DEFAULT_DATE_OVERRIDES,
  DEFAULT_SEASONAL_CAMPAIGNS,
  DEFAULT_SITE_CONTENT,
  DEFAULT_STUDIO_SETTINGS,
  PACKAGES,
  PORTFOLIO_ITEMS,
  SEED_BOOKINGS,
  SEED_GALLERIES,
  TIME_SLOTS,
} from '../data/catalog';
import { AiPersonaConfig, DEFAULT_AI_PERSONA } from '../types/ai';
import {
  AddonItem,
  BankConfig,
  BookedSlot,
  BookingRecord,
  CustomPromoCode,
  DateOverride,
  GalleryRecord,
  PhotoPackage,
  PortfolioItem,
  SeasonalCampaign,
  SiteContent,
  StudioSettings,
  TimeSlotId,
} from '../types/studio';
import { isCloudSyncableUrl } from '../utils/mediaHelper';
import { MAX_BOOKING_NOTES_CODEPOINTS, sliceUnicodeCodePoints } from '../utils/bookingNotes';
import { unwrapSignedCache, wrapSignedCache } from '../utils/antiTamper';
import {
  getTodayVnIso,
  getUpcomingDates,
  slotClaimBelongsToOtherActiveBooking,
} from '../utils/studioLogic';
import { sanitizeUiUxConfig } from '../utils/uiUxHelpers';
import { auth, db, handleFirestoreError, isVerifiedAdminUser, OperationType } from './firebase';

const STORAGE_KEYS = {
  settings: 'nostaldern_settings_v2',
  campaigns: 'nostaldern_campaigns_v2',
  overrides: 'nostaldern_overrides_v2',
  bookings: 'nostaldern_bookings_v2',
  galleries: 'nostaldern_galleries_v2',
  siteContent: 'nostaldern_site_content_v2',
  portfolio: 'nostaldern_portfolio_v2',
  customPromos: 'nostaldern_custom_promos_v2',
  packages: 'nostaldern_packages_v2',
  addons: 'nostaldern_addons_v2',
};

const PUBLIC_SLOT_PAGE_SIZE = 200;
const PUBLIC_SLOT_MAX_PAGES = 20;
const PUBLIC_CALENDAR_DAYS = 21;
const PUBLIC_SLOT_IDS: TimeSlotId[] = ['morning', 'afternoon', 'evening'];

function isFirestorePermissionDenied(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  return code === 'permission-denied' || code === 'firestore/permission-denied';
}

async function fetchPublicSlotsFromCollection(
  collectionName: 'slot_availability' | 'booked_slots',
  todayVn: string,
): Promise<BookedSlot[]> {
  const slots: BookedSlot[] = [];
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;

  for (let page = 0; page < PUBLIC_SLOT_MAX_PAGES; page += 1) {
    const baseQuery = lastDoc
      ? query(
          collection(db, collectionName),
          where('date', '>=', todayVn),
          orderBy('date'),
          startAfter(lastDoc),
          limit(PUBLIC_SLOT_PAGE_SIZE),
        )
      : query(
          collection(db, collectionName),
          where('date', '>=', todayVn),
          orderBy('date'),
          limit(PUBLIC_SLOT_PAGE_SIZE),
        );
    const snapshot: QuerySnapshot<DocumentData> = await getDocs(baseQuery);

    snapshot.forEach((document) => {
      const data = document.data();
      if (
        typeof data.date !== 'string' ||
        typeof data.slotId !== 'string' ||
        !PUBLIC_SLOT_IDS.includes(data.slotId as TimeSlotId)
      ) {
        return;
      }

      const rawStatus = data.status;
      slots.push({
        bookingCode: collectionName === 'booked_slots' ? String(data.bookingCode || '') : '',
        date: data.date,
        slotId: data.slotId as TimeSlotId,
        status:
          rawStatus === 'cancelled'
            ? 'cancelled'
            : rawStatus === 'pending'
              ? 'pending'
              : 'deposited',
        ownerUid: collectionName === 'booked_slots' ? String(data.ownerUid || '') : '',
      });
    });

    if (snapshot.size < PUBLIC_SLOT_PAGE_SIZE) break;
    lastDoc = snapshot.docs[snapshot.docs.length - 1];
  }

  return slots;
}

function mergePublicSlotCollections(
  availabilitySlots: BookedSlot[],
  legacySlots: BookedSlot[],
): BookedSlot[] {
  const statusRank = (status: string) =>
    status !== 'pending' && status !== 'cancelled' ? 2 : status === 'pending' ? 1 : 0;
  const bySlot = new Map<string, BookedSlot>();
  for (const slot of [...availabilitySlots, ...legacySlots]) {
    const key = `${slot.date}_${slot.slotId}`;
    const current = bySlot.get(key);
    if (!current || statusRank(slot.status) > statusRank(current.status)) {
      bySlot.set(key, slot);
    }
  }
  return Array.from(bySlot.values());
}

function makeFailClosedPublicCalendarSlots(): BookedSlot[] {
  // If neither collection can be read, treat the entire visible booking horizon as unavailable.
  // This avoids turning a permission/network failure into apparently open and bookable slots.
  return getUpcomingDates(new Date(), PUBLIC_CALENDAR_DAYS).flatMap((date) =>
    PUBLIC_SLOT_IDS.map((slotId) => ({
      bookingCode: '',
      date,
      slotId,
      status: 'deposited' as const,
      ownerUid: '',
    })),
  );
}

const DELETED_AI_IMAGE_RE =
  /(\/src\/assets\/images\/|\/assets\/showcase\/|hero_courtyard_portrait|portfolio_duo_cafe|portfolio_school_sport|portfolio_solo_aodai)/i;

const LEGACY_AI_PORTFOLIO_TITLES = new Set([
  'nắng chiều áo dài bên tường vàng',
  'buổi chiều đôi bạn thân góc cửa sổ',
  'tan học & giải đấu sân trường hoàng hôn',
  'hành lang giờ tan trường nắng vàng',
]);

function stripDeletedAiPath(url?: string): string {
  if (!url) return '';
  if (DELETED_AI_IMAGE_RE.test(url)) {
    return '';
  }
  return url;
}

function isLegacyAiPortfolioItem(item: { title?: unknown; imageUrl?: unknown }): boolean {
  const url = typeof item.imageUrl === 'string' ? item.imageUrl.trim() : '';
  if (!url || DELETED_AI_IMAGE_RE.test(url)) return true;
  const title = typeof item.title === 'string' ? item.title.trim().toLowerCase() : '';
  return LEGACY_AI_PORTFOLIO_TITLES.has(title);
}

const LEGACY_DEMO_CODES = new Set(['NS261201', 'NS261202', 'NS261203']);

function isLegacyDemoRecord(record: { bookingCode?: string; ownerUid?: string }): boolean {
  return (
    record.ownerUid === 'demo-user' ||
    (typeof record.bookingCode === 'string' &&
      LEGACY_DEMO_CODES.has(record.bookingCode.trim().toUpperCase()))
  );
}

function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const unwrapped = unwrapSignedCache<T>(raw);
    if (unwrapped.tampered || unwrapped.data === null) {
      // Tampered or unsigned DevTools edit detected — restore clean fallback immediately
      writeLocal(key, fallback);
      return fallback;
    }
    return unwrapped.data;
  } catch {
    return fallback;
  }
}

function writeLocal<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, wrapSignedCache(value));
  } catch {
    // Ignore storage quota issues
  }
}

export interface LocalStudioState {
  settings: StudioSettings;
  campaigns: SeasonalCampaign[];
  overrides: DateOverride[];
  bookings: BookingRecord[];
  galleries: GalleryRecord[];
  siteContent: SiteContent;
  portfolio: PortfolioItem[];
  customPromos: CustomPromoCode[];
  packages: PhotoPackage[];
  addons: AddonItem[];
}

function sanitizeLegacyCampaign(c: SeasonalCampaign): SeasonalCampaign {
  const defaultXmas = DEFAULT_SEASONAL_CAMPAIGNS.find((d) => d.id === 'christmas');
  const defaultMain = DEFAULT_SEASONAL_CAMPAIGNS.find((d) => d.id === 'default');
  const cleanedHero = stripDeletedAiPath(c.heroImage);

  if (
    c.id === 'christmas' &&
    (c.promoCode === 'NOELFLASH' || c.freeAddonId === 'flash-support') &&
    defaultXmas
  ) {
    return { ...defaultXmas, heroImage: cleanedHero };
  }
  if (c.id === 'christmas' && defaultXmas) {
    return {
      ...c,
      heroImage: cleanedHero,
      headline:
        c.headline === 'Chụp đêm Giáng Sinh cực nét giữa phố đèn ấm áp với Canon 6D.'
          ? defaultXmas.headline
          : c.headline,
      seasonalBonusNote:
        c.seasonalBonusNote ===
        'Tối ưu ánh sáng bokeh đèn cây thông & giữ màu da ấm mịn trên Canon EOS 6D.'
          ? defaultXmas.seasonalBonusNote
          : c.seasonalBonusNote,
    };
  }
  if (c.id === 'default' && defaultMain) {
    return {
      ...c,
      heroImage: cleanedHero,
      kicker:
        c.kicker === 'An Giang · Canon EOS 6D Full-Frame' ? defaultMain.kicker : c.kicker,
    };
  }
  return { ...c, heroImage: cleanedHero };
}

function sanitizeAiPersona(raw?: Partial<AiPersonaConfig> | null): AiPersonaConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawName = typeof src.assistantName === 'string' ? src.assistantName.trim() : '';
  return {
    assistantName:
      rawName && rawName !== 'Trợ lý AI Nostaldern'
        ? rawName.slice(0, 60)
        : DEFAULT_AI_PERSONA.assistantName,
    customInstructions:
      typeof src.customInstructions === 'string'
        ? src.customInstructions.slice(0, 2000)
        : DEFAULT_AI_PERSONA.customInstructions,
    autoReplyInLiveChat:
      typeof src.autoReplyInLiveChat === 'boolean'
        ? src.autoReplyInLiveChat
        : DEFAULT_AI_PERSONA.autoReplyInLiveChat,
  };
}

function sanitizeLegacySiteContent(rawSite: Partial<SiteContent>): SiteContent {
  const migratedHighlights =
    Array.isArray(rawSite.highlights) && rawSite.highlights.length > 0
      ? rawSite.highlights.map((hl) =>
          hl.title === 'Canon EOS 6D Full-Frame' ? DEFAULT_SITE_CONTENT.highlights[0] : hl,
        )
      : DEFAULT_SITE_CONTENT.highlights;

  return {
    ...DEFAULT_SITE_CONTENT,
    ...rawSite,
    cameraGear:
      rawSite.cameraGear === 'Canon EOS 6D Full-Frame · Hậu kỳ thủ công từ file RAW'
        ? DEFAULT_SITE_CONTENT.cameraGear
        : rawSite.cameraGear || DEFAULT_SITE_CONTENT.cameraGear,
    portfolioHeading:
      rawSite.portfolioHeading === 'Ảnh thực tế & Chất màu Canon 6D'
        ? DEFAULT_SITE_CONTENT.portfolioHeading
        : rawSite.portfolioHeading || DEFAULT_SITE_CONTENT.portfolioHeading,
    aboutBody: rawSite.aboutBody?.includes('sử dụng máy Full-frame Canon EOS 6D')
      ? DEFAULT_SITE_CONTENT.aboutBody
      : rawSite.aboutBody || DEFAULT_SITE_CONTENT.aboutBody,
    heroCoverUrl: stripDeletedAiPath(rawSite.heroCoverUrl),
    beforeAfterRawUrl: stripDeletedAiPath(rawSite.beforeAfterRawUrl),
    beforeAfterRetouchUrl: stripDeletedAiPath(rawSite.beforeAfterRetouchUrl),
    highlights: migratedHighlights,
    uiUx: sanitizeUiUxConfig(rawSite.uiUx),
  };
}

export function loadLocalState(): LocalStudioState {
  const campaigns = readLocal<SeasonalCampaign[]>(
    STORAGE_KEYS.campaigns,
    DEFAULT_SEASONAL_CAMPAIGNS,
  ).map(sanitizeLegacyCampaign);

  const galleries = readLocal<GalleryRecord[]>(STORAGE_KEYS.galleries, SEED_GALLERIES)
    .filter((g) => !isLegacyDemoRecord(g))
    .map((g) => ({
      ...g,
      photos: g.photos.filter((p) => !DELETED_AI_IMAGE_RE.test(p.previewUrl || '')),
    }));

  const rawSite = readLocal<Partial<SiteContent>>(STORAGE_KEYS.siteContent, DEFAULT_SITE_CONTENT);
  const siteContent = sanitizeLegacySiteContent(rawSite);

  const portfolio = readLocal<PortfolioItem[]>(STORAGE_KEYS.portfolio, PORTFOLIO_ITEMS).filter(
    (item) => !isLegacyAiPortfolioItem(item),
  );

  const packages = readLocal<PhotoPackage[]>(STORAGE_KEYS.packages, PACKAGES).map((pkg) =>
    pkg.id === 'solo-night' && pkg.name === 'Solo Night (kèm Flash)'
      ? {
          ...pkg,
          name: 'Solo Night',
          description: 'Chụp tối quán cafe, phố đèn đêm tự nhiên · Full ảnh gốc lọc lỗi · Retouch 6 tấm',
        }
      : pkg,
  );

  const addons = readLocal<AddonItem[]>(STORAGE_KEYS.addons, ADDONS).filter(
    (addon) => addon.id !== 'flash-support',
  );

  const rawSettings = readLocal<StudioSettings>(STORAGE_KEYS.settings, DEFAULT_STUDIO_SETTINGS);
  const settings: StudioSettings = {
    ...DEFAULT_STUDIO_SETTINGS,
    ...rawSettings,
    bank: sanitizeLegacyBankConfig(rawSettings.bank),
    aiPersona: sanitizeAiPersona(rawSettings.aiPersona),
  };

  const bookings = readLocal<BookingRecord[]>(STORAGE_KEYS.bookings, SEED_BOOKINGS).filter(
    (b) => !isLegacyDemoRecord(b),
  );

  return {
    settings,
    campaigns,
    overrides: readLocal<DateOverride[]>(STORAGE_KEYS.overrides, DEFAULT_DATE_OVERRIDES),
    bookings,
    galleries,
    siteContent,
    portfolio,
    customPromos: readLocal<CustomPromoCode[]>(STORAGE_KEYS.customPromos, DEFAULT_CUSTOM_PROMOS),
    packages,
    addons,
  };
}

function sanitizeLegacyBankConfig(raw?: Partial<BankConfig>): BankConfig {
  if (!raw || !raw.bankAccount) {
    return { ...DEFAULT_STUDIO_SETTINGS.bank };
  }
  const isOldPlaceholder =
    raw.bankAccount.trim() === '0942035977' &&
    (!raw.bankAccountName || raw.bankAccountName.trim().toUpperCase() === 'NOSTALDERN STUDIO');
  if (isOldPlaceholder) {
    return { ...DEFAULT_STUDIO_SETTINGS.bank };
  }
  const matchesDefaultAccount =
    raw.bankAccount.trim().toUpperCase() === DEFAULT_STUDIO_SETTINGS.bank.bankAccount;
  return {
    bankId: raw.bankId || DEFAULT_STUDIO_SETTINGS.bank.bankId,
    bankName: raw.bankName || DEFAULT_STUDIO_SETTINGS.bank.bankName,
    bankAccount: raw.bankAccount,
    bankAccountName: raw.bankAccountName || DEFAULT_STUDIO_SETTINGS.bank.bankAccountName,
    qrImageUrl:
      raw.qrImageUrl !== undefined
        ? raw.qrImageUrl
        : matchesDefaultAccount
          ? DEFAULT_BANK_QR_IMAGE
          : '',
  };
}

export function persistLocalState(patch: Partial<LocalStudioState>): void {
  if (patch.settings) writeLocal(STORAGE_KEYS.settings, patch.settings);
  if (patch.campaigns) writeLocal(STORAGE_KEYS.campaigns, patch.campaigns);
  if (patch.overrides) writeLocal(STORAGE_KEYS.overrides, patch.overrides);
  if (patch.bookings) writeLocal(STORAGE_KEYS.bookings, patch.bookings);
  if (patch.galleries) writeLocal(STORAGE_KEYS.galleries, patch.galleries);
  if (patch.siteContent) writeLocal(STORAGE_KEYS.siteContent, patch.siteContent);
  if (patch.portfolio) writeLocal(STORAGE_KEYS.portfolio, patch.portfolio);
  if (patch.customPromos) writeLocal(STORAGE_KEYS.customPromos, patch.customPromos);
  if (patch.packages) writeLocal(STORAGE_KEYS.packages, patch.packages);
  if (patch.addons) writeLocal(STORAGE_KEYS.addons, patch.addons);
}

export async function fetchPublicStudioData(): Promise<{
  settings?: StudioSettings;
  campaigns?: SeasonalCampaign[];
  overrides?: DateOverride[];
  bookedSlots?: BookedSlot[];
  siteContent?: SiteContent;
  portfolio?: PortfolioItem[];
  customPromos?: CustomPromoCode[];
  packages?: PhotoPackage[];
  addons?: AddonItem[];
}> {
  const result: {
    settings?: StudioSettings;
    campaigns?: SeasonalCampaign[];
    overrides?: DateOverride[];
    bookedSlots?: BookedSlot[];
    siteContent?: SiteContent;
    portfolio?: PortfolioItem[];
    customPromos?: CustomPromoCode[];
    packages?: PhotoPackage[];
    addons?: AddonItem[];
  } = {};

  await Promise.all([
    (async () => {
      try {
        const settingsSnap = await getDoc(doc(db, 'studio_settings', 'main'));
        if (settingsSnap.exists()) {
          const data = settingsSnap.data();
          result.settings = {
            bank: sanitizeLegacyBankConfig({
              bankId: data.bankId,
              bankName: data.bankName,
              bankAccount: data.bankAccount,
              bankAccountName: data.bankAccountName,
              qrImageUrl: typeof data.qrImageUrl === 'string' ? data.qrImageUrl : undefined,
            }),
            seasonMode: data.seasonMode === 'manual' ? 'manual' : 'auto',
            manualSeasonId: data.manualSeasonId || 'default',
            activeProfileId: data.activeProfileId || DEFAULT_STUDIO_SETTINGS.activeProfileId,
            scheduleProfiles:
              Array.isArray(data.scheduleProfiles) && data.scheduleProfiles.length > 0
                ? data.scheduleProfiles
                : DEFAULT_STUDIO_SETTINGS.scheduleProfiles,
            aiPersona: sanitizeAiPersona(data.aiPersona),
          };
        }
      } catch (err) {
        console.warn('Settings fetch fallback:', err);
      }
    })(),
    (async () => {
      try {
        const siteSnap = await getDoc(doc(db, 'site_content', 'main'));
        if (siteSnap.exists()) {
          const data = siteSnap.data();
          result.siteContent = sanitizeLegacySiteContent({
            brandName: data.brandName || DEFAULT_SITE_CONTENT.brandName,
            brandSubtitle: data.brandSubtitle || DEFAULT_SITE_CONTENT.brandSubtitle,
            logoUrl: data.logoUrl || DEFAULT_SITE_CONTENT.logoUrl,
            zaloPhone: data.zaloPhone || DEFAULT_SITE_CONTENT.zaloPhone,
            zaloUrl: data.zaloUrl || DEFAULT_SITE_CONTENT.zaloUrl,
            tiktokHandle: data.tiktokHandle || DEFAULT_SITE_CONTENT.tiktokHandle,
            tiktokUrl: data.tiktokUrl || DEFAULT_SITE_CONTENT.tiktokUrl,
            region: data.region || DEFAULT_SITE_CONTENT.region,
            cameraGear: data.cameraGear || DEFAULT_SITE_CONTENT.cameraGear,
            heroCoverUrl: stripDeletedAiPath(data.heroCoverUrl),
            heroCaption: data.heroCaption || DEFAULT_SITE_CONTENT.heroCaption,
            portfolioHeading: data.portfolioHeading || DEFAULT_SITE_CONTENT.portfolioHeading,
            portfolioSubheading: data.portfolioSubheading || DEFAULT_SITE_CONTENT.portfolioSubheading,
            beforeAfterTitle: data.beforeAfterTitle || DEFAULT_SITE_CONTENT.beforeAfterTitle,
            beforeAfterSubtitle: data.beforeAfterSubtitle || DEFAULT_SITE_CONTENT.beforeAfterSubtitle,
            beforeAfterExif: data.beforeAfterExif || DEFAULT_SITE_CONTENT.beforeAfterExif,
            beforeAfterRawUrl: stripDeletedAiPath(data.beforeAfterRawUrl),
            beforeAfterRetouchUrl: stripDeletedAiPath(data.beforeAfterRetouchUrl),
            aboutKicker: data.aboutKicker || DEFAULT_SITE_CONTENT.aboutKicker,
            aboutTitle: data.aboutTitle || DEFAULT_SITE_CONTENT.aboutTitle,
            aboutBody: data.aboutBody || DEFAULT_SITE_CONTENT.aboutBody,
            bookingTermsNote: data.bookingTermsNote || DEFAULT_SITE_CONTENT.bookingTermsNote,
            highlights:
              Array.isArray(data.highlights) && data.highlights.length > 0
                ? data.highlights
                : DEFAULT_SITE_CONTENT.highlights,
            showSeasonalBanner:
              typeof data.showSeasonalBanner === 'boolean'
                ? data.showSeasonalBanner
                : DEFAULT_SITE_CONTENT.showSeasonalBanner,
            showPortfolio:
              typeof data.showPortfolio === 'boolean'
                ? data.showPortfolio
                : DEFAULT_SITE_CONTENT.showPortfolio,
            bookingPaused:
              typeof data.bookingPaused === 'boolean'
                ? data.bookingPaused
                : DEFAULT_SITE_CONTENT.bookingPaused,
            bookingPausedMessage:
              typeof data.bookingPausedMessage === 'string'
                ? data.bookingPausedMessage
                : DEFAULT_SITE_CONTENT.bookingPausedMessage,
            heroHeadingFont:
              data.heroHeadingFont === 'sans' || data.heroHeadingFont === 'editorial'
                ? data.heroHeadingFont
                : DEFAULT_SITE_CONTENT.heroHeadingFont,
            heroHeadingSize:
              data.heroHeadingSize === 'compact' ||
              data.heroHeadingSize === 'large' ||
              data.heroHeadingSize === 'default'
                ? data.heroHeadingSize
                : DEFAULT_SITE_CONTENT.heroHeadingSize,
            heroPrimaryCta:
              typeof data.heroPrimaryCta === 'string'
                ? data.heroPrimaryCta
                : DEFAULT_SITE_CONTENT.heroPrimaryCta,
            heroSecondaryCta:
              typeof data.heroSecondaryCta === 'string'
                ? data.heroSecondaryCta
                : DEFAULT_SITE_CONTENT.heroSecondaryCta,
            heroPlateTopRight:
              typeof data.heroPlateTopRight === 'string'
                ? data.heroPlateTopRight
                : DEFAULT_SITE_CONTENT.heroPlateTopRight,
            heroPlateBottomLeft:
              typeof data.heroPlateBottomLeft === 'string'
                ? data.heroPlateBottomLeft
                : DEFAULT_SITE_CONTENT.heroPlateBottomLeft,
            pricingHeading:
              typeof data.pricingHeading === 'string'
                ? data.pricingHeading
                : DEFAULT_SITE_CONTENT.pricingHeading,
            uiUx: sanitizeUiUxConfig(data.uiUx),
          });
        }
      } catch (err) {
        console.warn('Site content fetch fallback:', err);
      }
    })(),
    (async () => {
      try {
        const portSnap = await getDocs(query(collection(db, 'portfolio_items'), limit(100)));
        const list: PortfolioItem[] = [];
        portSnap.forEach((d) => {
          const data = d.data();
          if (isLegacyAiPortfolioItem({ title: data.title, imageUrl: data.imageUrl })) {
            return;
          }
          const url = stripDeletedAiPath(data.imageUrl);
          if (url) {
            list.push({
              id: data.id || d.id,
              title: data.title,
              category: data.category,
              categoryLabel: data.categoryLabel,
              exif: data.exif || '',
              location: data.location || '',
              imageUrl: url,
              aspect: data.aspect === 'portrait' ? 'portrait' : 'landscape',
              ...(typeof data.sortOrder === 'number' ? { sortOrder: data.sortOrder } : {}),
            });
          }
        });
        list.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
        result.portfolio = list;
      } catch (err) {
        console.warn('Portfolio fetch fallback:', err);
      }
    })(),
    (async () => {
      try {
        const promoSnap = await getDocs(query(collection(db, 'promo_codes'), limit(100)));
        const list: CustomPromoCode[] = [];
        promoSnap.forEach((d) => {
          const data = d.data();
          list.push({
            id: data.id || d.id,
            code: data.code,
            label: data.label,
            discountType: data.discountType,
            discountValue: data.discountValue,
            freeAddonId: data.freeAddonId,
            minOrder: data.minOrder,
            enabled: Boolean(data.enabled),
            expiresAt: data.expiresAt,
            note: data.note,
          });
        });
        result.customPromos = list;
      } catch (err) {
        console.warn('Promos fetch fallback:', err);
      }
    })(),
    (async () => {
      try {
        const pkgSnap = await getDocs(query(collection(db, 'packages'), limit(50)));
        if (pkgSnap.empty) {
          result.packages = PACKAGES;
        } else {
          const remoteById = new Map<string, PhotoPackage>();
          pkgSnap.forEach((d) => {
            const data = d.data();
            remoteById.set(d.id, {
              id: data.id || d.id,
              category: data.category,
              categoryLabel: data.categoryLabel,
              name: data.name,
              badge: data.badge,
              duration: data.duration,
              retouchCount: data.retouchCount,
              price: data.price,
              isPerStudent: data.isPerStudent,
              minTotal: data.minTotal,
              minStudents: data.minStudents,
              maxStudents: data.maxStudents,
              includesReels: data.includesReels,
              description: data.description,
              enabled: data.enabled !== false,
              ...(typeof data.defaultLocation === 'string' && data.defaultLocation
                ? { defaultLocation: data.defaultLocation }
                : {}),
              ...(typeof data.defaultMapUrl === 'string' && data.defaultMapUrl
                ? { defaultMapUrl: data.defaultMapUrl }
                : {}),
            });
          });
          const merged = PACKAGES.map((p) => remoteById.get(p.id) ?? p);
          remoteById.forEach((val, key) => {
            if (!PACKAGES.some((p) => p.id === key)) merged.push(val);
          });
          result.packages = merged;
        }
      } catch (err) {
        console.warn('Packages fetch fallback:', err);
      }
    })(),
    (async () => {
      try {
        const campSnap = await getDocs(query(collection(db, 'seasonal_campaigns'), limit(12)));
        if (!campSnap.empty) {
          const overridesById = new Map<string, Record<string, unknown>>();
          campSnap.forEach((d) => overridesById.set(d.id, d.data()));
          result.campaigns = DEFAULT_SEASONAL_CAMPAIGNS.map((base) => {
            const remote = overridesById.get(base.id);
            if (!remote) return base;
            return sanitizeLegacyCampaign({
              ...base,
              name: typeof remote.name === 'string' ? remote.name : base.name,
              shortName:
                typeof remote.shortName === 'string' ? remote.shortName : base.shortName,
              enabled: typeof remote.enabled === 'boolean' ? remote.enabled : base.enabled,
              startMonthDay:
                typeof remote.startMonthDay === 'string' ? remote.startMonthDay : base.startMonthDay,
              endMonthDay:
                typeof remote.endMonthDay === 'string' ? remote.endMonthDay : base.endMonthDay,
              kicker: typeof remote.kicker === 'string' ? remote.kicker : base.kicker,
              headline: typeof remote.headline === 'string' ? remote.headline : base.headline,
              subheadline:
                typeof remote.subheadline === 'string' ? remote.subheadline : base.subheadline,
              bannerText: typeof remote.bannerText === 'string' ? remote.bannerText : base.bannerText,
              seasonalBonusNote:
                typeof remote.seasonalBonusNote === 'string'
                  ? remote.seasonalBonusNote
                  : base.seasonalBonusNote,
              promoCode: typeof remote.promoCode === 'string' ? remote.promoCode : base.promoCode,
              promoLabel:
                typeof remote.promoLabel === 'string' ? remote.promoLabel : base.promoLabel,
              discountType:
                remote.discountType === 'percent' ||
                remote.discountType === 'fixed' ||
                remote.discountType === 'free_addon'
                  ? remote.discountType
                  : base.discountType,
              discountValue:
                typeof remote.discountValue === 'number' ? remote.discountValue : base.discountValue,
              minOrder: typeof remote.minOrder === 'number' ? remote.minOrder : base.minOrder,
              freeAddonId:
                typeof remote.freeAddonId === 'string' ? remote.freeAddonId : base.freeAddonId,
              featuredPackageIds: Array.isArray(remote.featuredPackageIds)
                ? (remote.featuredPackageIds as string[])
                : base.featuredPackageIds,
              heroImage:
                typeof remote.heroImage === 'string'
                  ? stripDeletedAiPath(remote.heroImage)
                  : base.heroImage,
              theme: {
                ...base.theme,
                accentSeason:
                  typeof remote.accentSeason === 'string'
                    ? remote.accentSeason
                    : base.theme.accentSeason,
                motifLabel:
                  typeof remote.motifLabel === 'string'
                    ? remote.motifLabel
                    : base.theme.motifLabel,
                bgCanvas:
                  typeof remote.bgCanvas === 'string' ? remote.bgCanvas : base.theme.bgCanvas,
                bgSurface:
                  typeof remote.bgSurface === 'string' ? remote.bgSurface : base.theme.bgSurface,
                inkPrimary:
                  typeof remote.inkPrimary === 'string'
                    ? remote.inkPrimary
                    : base.theme.inkPrimary,
              },
            });
          });
        }
      } catch (err) {
        console.warn('Campaigns fetch fallback:', err);
      }
    })(),
    (async () => {
      try {
        const ovSnap = await getDocs(query(collection(db, 'date_overrides'), limit(100)));
        const list: DateOverride[] = [];
        ovSnap.forEach((d) => {
          const data = d.data();
          list.push({
            date: data.date,
            mode: data.mode,
            reason: data.reason || '',
            enabledSlots: Array.isArray(data.enabledSlots) ? data.enabledSlots : [],
          });
        });
        result.overrides = list;
      } catch (err) {
        console.warn('Overrides fetch fallback:', err);
      }
    })(),
    (async () => {
      try {
        const addonSnap = await getDocs(query(collection(db, 'addons'), limit(50)));
        if (!addonSnap.empty) {
          const remoteById = new Map<string, AddonItem & { sortOrder?: number }>();
          addonSnap.forEach((d) => {
            const data = d.data();
            remoteById.set(d.id, {
              id: data.id || d.id,
              name: data.name,
              price: data.price,
              unitLabel: data.unitLabel || '',
              type:
                data.type === 'quantity' || data.type === 'distance' ? data.type : 'toggle',
              ...(typeof data.maxQty === 'number' ? { maxQty: data.maxQty } : {}),
              description: data.description || '',
              enabled: data.enabled !== false,
              ...(typeof data.sortOrder === 'number' ? { sortOrder: data.sortOrder } : {}),
            });
          });
          const merged = ADDONS.map((a) => remoteById.get(a.id) ?? a);
          remoteById.forEach((val, key) => {
            if (!ADDONS.some((a) => a.id === key)) merged.push(val);
          });
          result.addons = merged.map(({ ...item }) => {
            const clean = { ...item } as AddonItem & { sortOrder?: number };
            delete clean.sortOrder;
            return clean;
          });
        }
      } catch (err) {
        console.warn('Addons fetch fallback:', err);
      }
    })(),
    (async () => {
      const todayVn = getTodayVnIso();
      let availabilitySlots: BookedSlot[];
      try {
        // New rules keep the public calendar on the PII-free collection.
        // During a web-first rollout, older rules may deny this collection; in that case
        // the legacy public index remains readable until the hardened rules are deployed.
        availabilitySlots = await fetchPublicSlotsFromCollection('slot_availability', todayVn);
      } catch (availabilityError) {
        if (!isFirestorePermissionDenied(availabilityError)) {
          console.warn('Public calendar availability read failed; closing visible slots.', availabilityError);
          result.bookedSlots = makeFailClosedPublicCalendarSlots();
          return;
        }
        try {
          result.bookedSlots = await fetchPublicSlotsFromCollection('booked_slots', todayVn);
          console.info('Using legacy public slot index during Firestore rules transition.');
        } catch (legacyError) {
          console.warn('Public calendar slot reads failed; closing visible slots.', {
            availabilityError,
            legacyError,
          });
          result.bookedSlots = makeFailClosedPublicCalendarSlots();
        }
        return;
      }

      // While old rules remain active, merge both sources so a partially backfilled
      // availability index cannot hide an older confirmed slot. Hardened rules deny
      // the legacy read, in which case the PII-free index becomes authoritative.
      try {
        const legacySlots = await fetchPublicSlotsFromCollection('booked_slots', todayVn);
        result.bookedSlots = mergePublicSlotCollections(availabilitySlots, legacySlots);
      } catch (legacyError) {
        if (isFirestorePermissionDenied(legacyError)) {
          result.bookedSlots = availabilitySlots;
        } else {
          console.warn('Public calendar legacy fallback failed; closing visible slots.', legacyError);
          result.bookedSlots = makeFailClosedPublicCalendarSlots();
        }
      }
    })(),
  ]);

  return result;
}

function resolveSlotLabel(slotId: string): string {
  const slotDef = TIME_SLOTS.find((s) => s.id === slotId);
  return slotDef ? `${slotDef.label} (${slotDef.timeRange})` : slotId;
}

export async function fetchAuthorizedBookings(): Promise<BookingRecord[]> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];

  const path = 'bookings';
  const isAdmin = isVerifiedAdminUser(user);
  try {
    let snap: QuerySnapshot<DocumentData>;
    try {
      const orderedQ = isAdmin
        ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(100))
        : query(
            collection(db, path),
            where('ownerUid', '==', user.uid),
            orderBy('createdAt', 'desc'),
            limit(50),
          );
      snap = await getDocs(orderedQ);
    } catch (orderedErr) {
      if (isFirestorePermissionDenied(orderedErr)) throw orderedErr;
      const fallbackQ = isAdmin
        ? query(collection(db, path), limit(100))
        : query(collection(db, path), where('ownerUid', '==', user.uid), limit(50));
      snap = await getDocs(fallbackQ);
    }
    const items: BookingRecord[] = [];
    snap.forEach((d) => {
      const data = d.data();
      items.push({
        bookingCode: data.bookingCode,
        ownerUid: data.ownerUid,
        customerName: data.customerName,
        customerPhone: data.customerPhone,
        location: data.location,
        date: data.date,
        slotId: data.slotId,
        slotLabel: resolveSlotLabel(String(data.slotId || '')),
        packageId: data.packageId,
        packageName: data.packageName,
        addonSummary: Array.isArray(data.addonIds) ? data.addonIds : [],
        promoCode: data.promoCode || '',
        discountAmount: data.discountAmount || 0,
        seasonId: data.seasonId || 'default',
        peopleCount: data.peopleCount || 1,
        notes: data.notes || '',
        paymentMethod: data.paymentMethod || 'vietqr',
        bankRef: data.bankRef || '',
        totalAmount: data.totalAmount,
        depositAmount: data.depositAmount,
        paidAmount: data.paidAmount,
        status: data.status,
        allowPortfolio: Boolean(data.allowPortfolio),
        galleryPin: data.galleryPin,
        retouchQuota: typeof data.retouchQuota === 'number' ? data.retouchQuota : 5,
        createdAtIso: data.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
        confirmedAtIso: typeof data.confirmedAtIso === 'string' ? data.confirmedAtIso : undefined,
        rootFolderId: typeof data.rootFolderId === 'string' ? data.rootFolderId : undefined,
        rawFolderId: typeof data.rawFolderId === 'string' ? data.rawFolderId : undefined,
        retouchFolderId:
          typeof data.retouchFolderId === 'string' ? data.retouchFolderId : undefined,
        driveFolderUrl: typeof data.driveFolderUrl === 'string' ? data.driveFolderUrl : undefined,
      });
    });
    items.sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAuthorizedGalleries(): Promise<GalleryRecord[]> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];

  const path = 'galleries';
  const isAdmin = isVerifiedAdminUser(user);
  try {
    let snap: QuerySnapshot<DocumentData>;
    try {
      const orderedQ = isAdmin
        ? query(collection(db, path), orderBy('updatedAt', 'desc'), limit(100))
        : query(
            collection(db, path),
            where('ownerUid', '==', user.uid),
            orderBy('updatedAt', 'desc'),
            limit(50),
          );
      snap = await getDocs(orderedQ);
    } catch (orderedErr) {
      if (isFirestorePermissionDenied(orderedErr)) throw orderedErr;
      const fallbackQ = isAdmin
        ? query(collection(db, path), limit(100))
        : query(collection(db, path), where('ownerUid', '==', user.uid), limit(50));
      snap = await getDocs(fallbackQ);
    }
    const items: GalleryRecord[] = [];
    snap.forEach((d) => {
      const data = d.data();
      items.push({
        bookingCode: data.bookingCode || d.id,
        ownerUid: data.ownerUid || '',
        customerName: data.customerName || 'Khách hàng',
        packageName: data.packageName || 'Gói chụp Nostaldern',
        pin: data.pin || '0000',
        driveFolderUrl: data.driveFolderUrl || '',
        rootFolderId: typeof data.rootFolderId === 'string' ? data.rootFolderId : undefined,
        rawFolderId: typeof data.rawFolderId === 'string' ? data.rawFolderId : undefined,
        retouchFolderId:
          typeof data.retouchFolderId === 'string' ? data.retouchFolderId : undefined,
        retouchQuota: typeof data.retouchQuota === 'number' ? data.retouchQuota : 5,
        selectionLocked: Boolean(data.selectionLocked),
        balancePaid: Boolean(data.balancePaid),
        balanceAmount: typeof data.balanceAmount === 'number' ? data.balanceAmount : 0,
        photos: Array.isArray(data.photos) ? data.photos : [],
        updatedAtIso:
          typeof data.updatedAtIso === 'string'
            ? data.updatedAtIso
            : data.updatedAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
      });
    });
    items.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
    return items;
  } catch {
    return [];
  }
}

export function subscribeBookingRealtime(
  bookingCode: string,
  onUpdate: (patch: {
    paidAmount?: number;
    status?: BookingRecord['status'];
    bankRef?: string;
    confirmedAtIso?: string;
    rootFolderId?: string;
    rawFolderId?: string;
    retouchFolderId?: string;
    driveFolderUrl?: string;
  }) => void,
): () => void {
  const cleanCode = bookingCode.trim().toUpperCase();
  if (!cleanCode) return () => {};
  return onSnapshot(
    doc(db, 'bookings', cleanCode),
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      onUpdate({
        paidAmount: typeof data.paidAmount === 'number' ? data.paidAmount : undefined,
        status: typeof data.status === 'string' ? (data.status as BookingRecord['status']) : undefined,
        bankRef: typeof data.bankRef === 'string' ? data.bankRef : undefined,
        confirmedAtIso: typeof data.confirmedAtIso === 'string' ? data.confirmedAtIso : undefined,
        rootFolderId: typeof data.rootFolderId === 'string' ? data.rootFolderId : undefined,
        rawFolderId: typeof data.rawFolderId === 'string' ? data.rawFolderId : undefined,
        retouchFolderId:
          typeof data.retouchFolderId === 'string' ? data.retouchFolderId : undefined,
        driveFolderUrl: typeof data.driveFolderUrl === 'string' ? data.driveFolderUrl : undefined,
      });
    },
    () => {
      // Guest clients without Google Auth rely on Worker realtime polling fallback
    },
  );
}

export function subscribeGalleryRealtime(
  bookingCode: string,
  onUpdate: (patch: Partial<GalleryRecord>) => void,
): () => void {
  const cleanCode = bookingCode.trim().toUpperCase();
  if (!cleanCode) return () => {};
  return onSnapshot(
    doc(db, 'galleries', cleanCode),
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      onUpdate({
        driveFolderUrl: typeof data.driveFolderUrl === 'string' ? data.driveFolderUrl : undefined,
        rootFolderId: typeof data.rootFolderId === 'string' ? data.rootFolderId : undefined,
        rawFolderId: typeof data.rawFolderId === 'string' ? data.rawFolderId : undefined,
        retouchFolderId:
          typeof data.retouchFolderId === 'string' ? data.retouchFolderId : undefined,
        selectionLocked:
          typeof data.selectionLocked === 'boolean' ? data.selectionLocked : undefined,
        balancePaid: typeof data.balancePaid === 'boolean' ? data.balancePaid : undefined,
        photos: Array.isArray(data.photos) ? data.photos : undefined,
      });
    },
    () => {
      // Guest clients without Google Auth rely on Worker sync
    },
  );
}

export async function syncStudioSettingsToCloud(settings: StudioSettings): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const path = 'studio_settings/main';
  const cleanPersona = sanitizeAiPersona(settings.aiPersona);
  const cleanQrUrl =
    settings.bank.qrImageUrl && isCloudSyncableUrl(settings.bank.qrImageUrl)
      ? settings.bank.qrImageUrl.slice(0, 500)
      : '';
  try {
    await setDoc(doc(db, 'studio_settings', 'main'), {
      bankId: settings.bank.bankId.slice(0, 32),
      bankName: settings.bank.bankName.slice(0, 80),
      bankAccount: settings.bank.bankAccount.slice(0, 40),
      bankAccountName: settings.bank.bankAccountName.slice(0, 80),
      qrImageUrl: cleanQrUrl,
      seasonMode: settings.seasonMode,
      manualSeasonId: settings.manualSeasonId,
      activeProfileId: settings.activeProfileId,
      scheduleProfiles: settings.scheduleProfiles.slice(0, 12),
      aiPersona: {
        assistantName: cleanPersona.assistantName,
        customInstructions: cleanPersona.customInstructions,
        autoReplyInLiveChat: cleanPersona.autoReplyInLiveChat,
      },
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncSiteContentToCloud(content: SiteContent): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const path = 'site_content/main';
  const cleanUiUx = sanitizeUiUxConfig(content.uiUx);
  try {
    await setDoc(doc(db, 'site_content', 'main'), {
      brandName: content.brandName.slice(0, 80),
      brandSubtitle: content.brandSubtitle.slice(0, 120),
      logoUrl: isCloudSyncableUrl(content.logoUrl)
        ? content.logoUrl.slice(0, 500)
        : DEFAULT_SITE_CONTENT.logoUrl,
      zaloPhone: content.zaloPhone.slice(0, 32),
      zaloUrl: content.zaloUrl.slice(0, 300),
      tiktokHandle: content.tiktokHandle.slice(0, 64),
      tiktokUrl: content.tiktokUrl.slice(0, 300),
      region: content.region.slice(0, 160),
      cameraGear: content.cameraGear.slice(0, 160),
      heroCoverUrl: isCloudSyncableUrl(content.heroCoverUrl)
        ? content.heroCoverUrl.slice(0, 500)
        : '',
      heroCaption: content.heroCaption.slice(0, 160),
      portfolioHeading: content.portfolioHeading.slice(0, 140),
      portfolioSubheading: content.portfolioSubheading.slice(0, 300),
      beforeAfterTitle: content.beforeAfterTitle.slice(0, 140),
      beforeAfterSubtitle: content.beforeAfterSubtitle.slice(0, 300),
      beforeAfterExif: content.beforeAfterExif.slice(0, 120),
      beforeAfterRawUrl: isCloudSyncableUrl(content.beforeAfterRawUrl)
        ? content.beforeAfterRawUrl.slice(0, 500)
        : '',
      beforeAfterRetouchUrl: isCloudSyncableUrl(content.beforeAfterRetouchUrl)
        ? content.beforeAfterRetouchUrl.slice(0, 500)
        : '',
      aboutKicker: content.aboutKicker.slice(0, 80),
      aboutTitle: content.aboutTitle.slice(0, 160),
      aboutBody: content.aboutBody.slice(0, 800),
      bookingTermsNote: content.bookingTermsNote.slice(0, 600),
      highlights: content.highlights.slice(0, 6),
      showSeasonalBanner: content.showSeasonalBanner !== false,
      showPortfolio: content.showPortfolio !== false,
      bookingPaused: Boolean(content.bookingPaused),
      bookingPausedMessage: (content.bookingPausedMessage ?? '').slice(0, 300),
      heroHeadingFont: content.heroHeadingFont === 'sans' ? 'sans' : 'editorial',
      heroHeadingSize:
        content.heroHeadingSize === 'compact' || content.heroHeadingSize === 'large'
          ? content.heroHeadingSize
          : 'default',
      heroPrimaryCta: (content.heroPrimaryCta ?? '').slice(0, 80),
      heroSecondaryCta: (content.heroSecondaryCta ?? '').slice(0, 80),
      heroPlateTopRight: (content.heroPlateTopRight ?? '').slice(0, 80),
      heroPlateBottomLeft: (content.heroPlateBottomLeft ?? '').slice(0, 80),
      pricingHeading: (content.pricingHeading ?? '').slice(0, 140),
      uiUx: cleanUiUx,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncPortfolioItemToCloud(item: PortfolioItem): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  if (!isCloudSyncableUrl(item.imageUrl)) return false;
  const path = `portfolio_items/${item.id}`;
  try {
    await setDoc(doc(db, 'portfolio_items', item.id), {
      id: item.id,
      title: item.title.slice(0, 140),
      category: item.category,
      categoryLabel: item.categoryLabel.slice(0, 80),
      exif: item.exif.slice(0, 120),
      location: item.location.slice(0, 140),
      imageUrl: item.imageUrl.slice(0, 500),
      aspect: item.aspect,
      ...(typeof item.sortOrder === 'number'
        ? { sortOrder: Math.max(0, Math.min(10000, Math.round(item.sortOrder))) }
        : {}),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncPortfolioOrderToCloud(items: PortfolioItem[]): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const syncable = items
    .map((item, idx) => ({ ...item, sortOrder: idx }))
    .filter((item) => isCloudSyncableUrl(item.imageUrl));
  if (syncable.length === 0) return true;
  const path = 'portfolio_items';
  try {
    const batch = writeBatch(db);
    for (const item of syncable.slice(0, 100)) {
      batch.set(doc(db, 'portfolio_items', item.id), {
        id: item.id,
        title: item.title.slice(0, 140),
        category: item.category,
        categoryLabel: item.categoryLabel.slice(0, 80),
        exif: item.exif.slice(0, 120),
        location: item.location.slice(0, 140),
        imageUrl: item.imageUrl.slice(0, 500),
        aspect: item.aspect,
        sortOrder: item.sortOrder,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncAddonsToCloud(addons: AddonItem[]): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const path = 'addons';
  try {
    const batch = writeBatch(db);
    addons.slice(0, 50).forEach((addon, idx) => {
      batch.set(doc(db, 'addons', addon.id), {
        id: addon.id,
        name: addon.name.slice(0, 100),
        price: Math.max(0, Math.min(50000000, Math.round(addon.price))),
        unitLabel: addon.unitLabel.slice(0, 40),
        type: addon.type,
        ...(typeof addon.maxQty === 'number'
          ? { maxQty: Math.max(1, Math.min(100, Math.round(addon.maxQty))) }
          : {}),
        description: addon.description.slice(0, 300),
        enabled: addon.enabled !== false,
        sortOrder: idx,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePortfolioItemFromCloud(itemId: string): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const path = `portfolio_items/${itemId}`;
  try {
    await deleteDoc(doc(db, 'portfolio_items', itemId));
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncPromoCodeToCloud(promo: CustomPromoCode): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const path = `promo_codes/${promo.id}`;
  try {
    await setDoc(doc(db, 'promo_codes', promo.id), {
      id: promo.id,
      code: promo.code.trim().toUpperCase().slice(0, 32),
      label: promo.label.slice(0, 160),
      discountType: promo.discountType,
      discountValue: promo.discountValue,
      ...(promo.freeAddonId ? { freeAddonId: promo.freeAddonId.slice(0, 64) } : {}),
      minOrder: promo.minOrder,
      enabled: promo.enabled,
      ...(promo.expiresAt ? { expiresAt: promo.expiresAt.slice(0, 10) } : {}),
      ...(promo.note ? { note: promo.note.slice(0, 200) } : {}),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePromoCodeFromCloud(promoId: string): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const path = `promo_codes/${promoId}`;
  try {
    await deleteDoc(doc(db, 'promo_codes', promoId));
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncPackageToCloud(pkg: PhotoPackage): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const path = `packages/${pkg.id}`;
  try {
    await setDoc(doc(db, 'packages', pkg.id), {
      id: pkg.id,
      category: pkg.category,
      categoryLabel: pkg.categoryLabel.slice(0, 80),
      name: pkg.name.slice(0, 100),
      ...(pkg.badge ? { badge: pkg.badge.slice(0, 40) } : {}),
      duration: pkg.duration.slice(0, 60),
      retouchCount: pkg.retouchCount,
      price: pkg.price,
      ...(pkg.isPerStudent !== undefined ? { isPerStudent: pkg.isPerStudent } : {}),
      ...(pkg.minTotal !== undefined ? { minTotal: pkg.minTotal } : {}),
      ...(pkg.minStudents !== undefined ? { minStudents: pkg.minStudents } : {}),
      ...(pkg.maxStudents !== undefined ? { maxStudents: pkg.maxStudents } : {}),
      ...(pkg.includesReels !== undefined ? { includesReels: pkg.includesReels } : {}),
      description: pkg.description.slice(0, 300),
      enabled: pkg.enabled !== false,
      ...(pkg.defaultLocation !== undefined
        ? { defaultLocation: pkg.defaultLocation.slice(0, 160) }
        : {}),
      ...(pkg.defaultMapUrl !== undefined
        ? { defaultMapUrl: pkg.defaultMapUrl.slice(0, 500) }
        : {}),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePackageFromCloud(packageId: string): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const path = `packages/${packageId}`;
  try {
    await deleteDoc(doc(db, 'packages', packageId));
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncCampaignToCloud(campaign: SeasonalCampaign): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const path = `seasonal_campaigns/${campaign.id}`;
  try {
    await setDoc(doc(db, 'seasonal_campaigns', campaign.id), {
      id: campaign.id,
      name: campaign.name.slice(0, 80),
      shortName: campaign.shortName.slice(0, 60),
      enabled: campaign.enabled,
      startMonthDay: campaign.startMonthDay.slice(0, 5),
      endMonthDay: campaign.endMonthDay.slice(0, 5),
      kicker: campaign.kicker.slice(0, 140),
      headline: campaign.headline.slice(0, 160),
      subheadline: campaign.subheadline.slice(0, 320),
      bannerText: campaign.bannerText.slice(0, 200),
      seasonalBonusNote: campaign.seasonalBonusNote.slice(0, 240),
      promoCode: campaign.promoCode.slice(0, 32),
      promoLabel: campaign.promoLabel.slice(0, 160),
      discountType: campaign.discountType,
      discountValue: campaign.discountValue,
      minOrder: campaign.minOrder,
      ...(campaign.freeAddonId ? { freeAddonId: campaign.freeAddonId.slice(0, 64) } : {}),
      featuredPackageIds: campaign.featuredPackageIds.slice(0, 10),
      ...(isCloudSyncableUrl(campaign.heroImage)
        ? { heroImage: campaign.heroImage.slice(0, 500) }
        : {}),
      accentSeason: campaign.theme.accentSeason.slice(0, 32),
      motifLabel: campaign.theme.motifLabel.slice(0, 120),
      bgCanvas: campaign.theme.bgCanvas.slice(0, 32),
      bgSurface: campaign.theme.bgSurface.slice(0, 32),
      inkPrimary: campaign.theme.inkPrimary.slice(0, 32),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncDateOverrideToCloud(override: DateOverride): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const path = `date_overrides/${override.date}`;
  try {
    await setDoc(doc(db, 'date_overrides', override.date), {
      date: override.date,
      mode: override.mode,
      reason: override.reason.slice(0, 120),
      enabledSlots: override.enabledSlots.slice(0, 10),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteDateOverrideFromCloud(dateStr: string): Promise<boolean> {
  if (!isVerifiedAdminUser(auth.currentUser)) return false;
  const path = `date_overrides/${dateStr}`;
  try {
    await deleteDoc(doc(db, 'date_overrides', dateStr));
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function toPublicSlotStatus(status: string): 'pending' | 'booked' | 'cancelled' {
  if (status === 'cancelled') return 'cancelled';
  if (status === 'pending') return 'pending';
  return 'booked';
}

export async function syncBookingToCloud(
  booking: BookingRecord,
  mode: 'create' | 'update' = 'create',
): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  const isAdminUser = isVerifiedAdminUser(user);
  const bookingPath = `bookings/${booking.bookingCode}`;
  const slotKey = `${booking.date}_${booking.slotId}`;
  const slotPath = `booked_slots/${slotKey}`;
  const ownerUid = isAdminUser ? booking.ownerUid || user.uid : user.uid;

  const mutableBookingFields: Record<string, unknown> = {
    bookingCode: booking.bookingCode,
    ownerUid,
    customerName: booking.customerName.slice(0, 100),
    customerPhone: booking.customerPhone.slice(0, 24),
    location: booking.location.slice(0, 200),
    date: booking.date,
    slotId: booking.slotId,
    packageId: booking.packageId.slice(0, 64),
    packageName: booking.packageName.slice(0, 100),
    addonIds: booking.addonSummary.slice(0, 20),
    promoCode: booking.promoCode.slice(0, 32),
    discountAmount: booking.discountAmount,
    seasonId: booking.seasonId,
    peopleCount: booking.peopleCount,
    notes: sliceUnicodeCodePoints(booking.notes, MAX_BOOKING_NOTES_CODEPOINTS),
    paymentMethod: booking.paymentMethod,
    bankRef: isAdminUser ? booking.bankRef.slice(0, 80) : '',
    totalAmount: booking.totalAmount,
    depositAmount: booking.depositAmount,
    paidAmount: isAdminUser ? booking.paidAmount : 0,
    status: isAdminUser ? booking.status : 'pending',
    allowPortfolio: booking.allowPortfolio,
    galleryPin: booking.galleryPin,
    retouchQuota: booking.retouchQuota,
    ...(isAdminUser && booking.confirmedAtIso
      ? { confirmedAtIso: booking.confirmedAtIso }
      : {}),
    ...(booking.rootFolderId ? { rootFolderId: booking.rootFolderId.slice(0, 128) } : {}),
    ...(booking.rawFolderId ? { rawFolderId: booking.rawFolderId.slice(0, 128) } : {}),
    ...(booking.retouchFolderId ? { retouchFolderId: booking.retouchFolderId.slice(0, 128) } : {}),
    ...(booking.driveFolderUrl ? { driveFolderUrl: booking.driveFolderUrl.slice(0, 300) } : {}),
    updatedAt: serverTimestamp(),
  };

  try {
    if (mode === 'update') {
      if (!isAdminUser) {
        // Non-admin customer can only update notes & allowPortfolio on their own booking
        await updateDoc(doc(db, 'bookings', booking.bookingCode), {
          notes: sliceUnicodeCodePoints(booking.notes, MAX_BOOKING_NOTES_CODEPOINTS),
          allowPortfolio: booking.allowPortfolio,
          updatedAt: serverTimestamp(),
        });
        return true;
      }

      const bookingRef = doc(db, 'bookings', booking.bookingCode);
      const slotRef = doc(db, 'booked_slots', slotKey);
      const availabilityRef = doc(db, 'slot_availability', slotKey);

      const [bookingSnap, slotSnap] = await Promise.all([
        getDoc(bookingRef),
        getDoc(slotRef),
      ]);

      const resolvedOwnerUid =
        bookingSnap.exists() &&
        typeof bookingSnap.data().ownerUid === 'string' &&
        bookingSnap.data().ownerUid.trim()
          ? bookingSnap.data().ownerUid
          : ownerUid;

      const nextSlotStatus = booking.status;
      const batch = writeBatch(db);

      // Preserve immutable `createdAt` & `ownerUid` when updating existing docs so Firestore rules pass
      if (bookingSnap.exists()) {
        batch.update(bookingRef, {
          ...mutableBookingFields,
          ownerUid: resolvedOwnerUid,
        });
      } else {
        batch.set(bookingRef, {
          ...mutableBookingFields,
          ownerUid: resolvedOwnerUid,
          createdAt: serverTimestamp(),
        });
      }

      const existingSlotCode =
        slotSnap.exists() && typeof slotSnap.data().bookingCode === 'string'
          ? slotSnap.data().bookingCode.trim().toUpperCase()
          : '';
      const slotHeldByOtherActiveBooking = slotClaimBelongsToOtherActiveBooking(
        existingSlotCode,
        booking.bookingCode,
        String(slotSnap.data()?.status || ''),
      );

      if (!slotHeldByOtherActiveBooking) {
        if (slotSnap.exists()) {
          batch.update(slotRef, {
            bookingCode: booking.bookingCode,
            status: nextSlotStatus,
            ownerUid: resolvedOwnerUid,
          });
        } else {
          batch.set(slotRef, {
            bookingCode: booking.bookingCode,
            date: booking.date,
            slotId: booking.slotId,
            status: nextSlotStatus,
            ownerUid: resolvedOwnerUid,
            createdAt: serverTimestamp(),
          });
        }

        batch.set(availabilityRef, {
          date: booking.date,
          slotId: booking.slotId,
          status: toPublicSlotStatus(nextSlotStatus),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();

      // Best-effort keep any legacy bookingCode-keyed slot doc in sync when distinct from slotKey
      if (booking.bookingCode !== slotKey) {
        await updateDoc(doc(db, 'booked_slots', booking.bookingCode), {
          status: nextSlotStatus,
        }).catch(() => {});
      }
      return true;
    }

    // Create path: atomically commit slot claim, booking record, and public availability together
    const nextStatus = isAdminUser ? booking.status : 'pending';
    const slotRef = doc(db, 'booked_slots', slotKey);
    const batch = writeBatch(db);

    if (isAdminUser) {
      const existingSlotSnap = await getDoc(slotRef);
      const existingSlotStatus = existingSlotSnap.exists()
        ? String(existingSlotSnap.data().status || '')
        : '';
      if (
        existingSlotSnap.exists() &&
        (existingSlotStatus === 'cancelled' || existingSlotStatus === 'pending')
      ) {
        batch.update(slotRef, {
          bookingCode: booking.bookingCode,
          status: nextStatus,
          ownerUid,
        });
      } else {
        batch.set(slotRef, {
          bookingCode: booking.bookingCode,
          date: booking.date,
          slotId: booking.slotId,
          status: nextStatus,
          ownerUid,
          createdAt: serverTimestamp(),
        });
      }
    } else {
      batch.set(slotRef, {
        bookingCode: booking.bookingCode,
        date: booking.date,
        slotId: booking.slotId,
        status: nextStatus,
        ownerUid,
        createdAt: serverTimestamp(),
      });
    }
    batch.set(doc(db, 'bookings', booking.bookingCode), {
      ...mutableBookingFields,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'slot_availability', slotKey), {
      date: booking.date,
      slotId: booking.slotId,
      status: toPublicSlotStatus(nextStatus),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(
      error,
      mode === 'update' ? OperationType.UPDATE : OperationType.CREATE,
      bookingPath || slotPath,
    );
  }
}

function stripEphemeralWorkerSignature(rawUrl: string): string {
  if (!rawUrl || !rawUrl.includes('/api/drive/file/')) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.searchParams.has('sig') && !parsed.searchParams.has('exp')) return rawUrl;
    parsed.searchParams.delete('bc');
    parsed.searchParams.delete('exp');
    parsed.searchParams.delete('sig');
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export async function syncGalleryToCloud(gallery: GalleryRecord): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isVerifiedAdminUser(user)) return false;
  const path = `galleries/${gallery.bookingCode}`;
  try {
    const galleryRef = doc(db, 'galleries', gallery.bookingCode);
    const existingSnap = await getDoc(galleryRef);
    const existingOwnerUid =
      existingSnap.exists() &&
      typeof existingSnap.data().ownerUid === 'string' &&
      existingSnap.data().ownerUid.trim()
        ? existingSnap.data().ownerUid.trim()
        : '';
    const resolvedOwnerUid = existingOwnerUid || gallery.ownerUid || user.uid;

    await setDoc(
      galleryRef,
      {
        bookingCode: gallery.bookingCode,
        ownerUid: resolvedOwnerUid,
        customerName: gallery.customerName.slice(0, 100),
        packageName: gallery.packageName.slice(0, 100),
        pin: gallery.pin.slice(0, 4),
        driveFolderUrl: gallery.driveFolderUrl.slice(0, 300),
        ...(gallery.rootFolderId ? { rootFolderId: gallery.rootFolderId.slice(0, 128) } : {}),
        ...(gallery.rawFolderId ? { rawFolderId: gallery.rawFolderId.slice(0, 128) } : {}),
        ...(gallery.retouchFolderId
          ? { retouchFolderId: gallery.retouchFolderId.slice(0, 128) }
          : {}),
        retouchQuota: gallery.retouchQuota,
        selectionLocked: gallery.selectionLocked,
        balancePaid: gallery.balancePaid,
        balanceAmount: gallery.balanceAmount,
        photos: gallery.photos
          .filter((p) => isCloudSyncableUrl(p.previewUrl) || Boolean(p.driveFileId))
          .slice(0, 500)
          .map((p) => ({
            ...p,
            previewUrl: stripEphemeralWorkerSignature(p.previewUrl),
            finalUrl: stripEphemeralWorkerSignature(p.finalUrl),
          })),
        updatedAtIso: gallery.updatedAtIso,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface GalleryFieldPatch {
  balancePaid?: boolean;
  selectionLocked?: boolean;
  driveFolderUrl?: string;
  rootFolderId?: string;
  rawFolderId?: string;
  retouchFolderId?: string;
  pin?: string;
  retouchQuota?: number;
  balanceAmount?: number;
  customerName?: string;
  packageName?: string;
  updatedAtIso?: string;
}

export async function patchGalleryFieldsToCloud(
  bookingCode: string,
  patch: GalleryFieldPatch,
): Promise<boolean> {
  const user = auth.currentUser;
  const cleanCode = bookingCode.trim().toUpperCase();
  if (!cleanCode || !user || !user.emailVerified || !isVerifiedAdminUser(user)) return false;
  const path = `galleries/${cleanCode}`;
  const payload: Record<string, unknown> = {
    updatedAtIso: patch.updatedAtIso || new Date().toISOString(),
    updatedAt: serverTimestamp(),
  };
  if (typeof patch.balancePaid === 'boolean') payload.balancePaid = patch.balancePaid;
  if (typeof patch.selectionLocked === 'boolean') payload.selectionLocked = patch.selectionLocked;
  if (typeof patch.driveFolderUrl === 'string') {
    payload.driveFolderUrl = patch.driveFolderUrl.slice(0, 300);
  }
  if (typeof patch.rootFolderId === 'string' && patch.rootFolderId.trim()) {
    payload.rootFolderId = patch.rootFolderId.trim().slice(0, 128);
  }
  if (typeof patch.rawFolderId === 'string' && patch.rawFolderId.trim()) {
    payload.rawFolderId = patch.rawFolderId.trim().slice(0, 128);
  }
  if (typeof patch.retouchFolderId === 'string' && patch.retouchFolderId.trim()) {
    payload.retouchFolderId = patch.retouchFolderId.trim().slice(0, 128);
  }
  if (typeof patch.pin === 'string' && /^[0-9]{4}$/.test(patch.pin.trim())) {
    payload.pin = patch.pin.trim();
  }
  if (typeof patch.retouchQuota === 'number' && Number.isFinite(patch.retouchQuota)) {
    payload.retouchQuota = Math.max(0, Math.min(200, Math.round(patch.retouchQuota)));
  }
  if (typeof patch.balanceAmount === 'number' && Number.isFinite(patch.balanceAmount)) {
    payload.balanceAmount = Math.max(0, Math.min(50000000, Math.round(patch.balanceAmount)));
  }
  if (typeof patch.customerName === 'string') {
    payload.customerName = patch.customerName.slice(0, 100);
  }
  if (typeof patch.packageName === 'string') {
    payload.packageName = patch.packageName.slice(0, 100);
  }

  try {
    await updateDoc(doc(db, 'galleries', cleanCode), payload);
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBookingFromCloud(
  bookingCode: string,
  slotInfo?: { date: string; slotId: string },
): Promise<boolean> {
  const user = auth.currentUser;
  const cleanCode = bookingCode.trim().toUpperCase();
  if (!cleanCode || !user || !user.emailVerified || !isVerifiedAdminUser(user)) return false;

  const path = `bookings/${cleanCode}`;
  try {
    let resolvedDate = slotInfo?.date?.trim() || '';
    let resolvedSlotId = slotInfo?.slotId?.trim() || '';
    if (!resolvedDate || !resolvedSlotId) {
      const bookingSnap = await getDoc(doc(db, 'bookings', cleanCode));
      if (bookingSnap.exists()) {
        const data = bookingSnap.data();
        if (!resolvedDate && typeof data.date === 'string') resolvedDate = data.date;
        if (!resolvedSlotId && typeof data.slotId === 'string') resolvedSlotId = data.slotId;
      }
    }

    const batch = writeBatch(db);
    batch.delete(doc(db, 'bookings', cleanCode));
    batch.delete(doc(db, 'galleries', cleanCode));

    let slotKey: string | null = null;
    if (resolvedDate && resolvedSlotId) {
      slotKey = `${resolvedDate}_${resolvedSlotId}`;
      const slotRef = doc(db, 'booked_slots', slotKey);
      const slotSnap = await getDoc(slotRef);
      const slotBelongsToOtherBooking =
        slotSnap.exists() &&
        typeof slotSnap.data().bookingCode === 'string' &&
        slotSnap.data().bookingCode.trim().toUpperCase() !== cleanCode;

      if (!slotBelongsToOtherBooking) {
        batch.delete(slotRef);
        batch.delete(doc(db, 'slot_availability', slotKey));
      }
    }

    await batch.commit();

    // Best-effort cleanup of any legacy bookingCode-keyed slot doc when distinct from slotKey
    if (cleanCode !== slotKey) {
      await deleteDoc(doc(db, 'booked_slots', cleanCode)).catch(() => {});
    }
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
