import { LatLng } from '../utils/locationHelper';

export interface ShootingSpotPreset {
  id: string;
  name: string;
  area: 'Châu Thành' | 'Long Xuyên';
  bestTime: string;
  outfitTip: string;
  coords: LatLng;
}

export const AN_GIANG_SHOOTING_SPOTS: ShootingSpotPreset[] = [
  {
    id: 'chau-thanh-school',
    name: 'Khu vực trường học / Trung tâm Châu Thành',
    area: 'Châu Thành',
    bestTime: '15:30 – 17:15 (nắng xiên mềm)',
    outfitTip: 'Đồng phục, áo dài trắng hoặc sơ mi sáng màu',
    coords: { lat: 10.464109, lng: 105.326461 },
  },
  {
    id: 'chau-thanh-cafe',
    name: 'Quán cafe sân vườn / Tone gỗ Châu Thành',
    area: 'Châu Thành',
    bestTime: '08:00 – 10:00 hoặc 15:00 – 17:00',
    outfitTip: 'Váy be, áo polo trắng, tone nâu – kem nhẹ nhàng',
    coords: { lat: 10.4585, lng: 105.3312 },
  },
  {
    id: 'lx-bo-ho',
    name: 'Công viên / Bờ hồ Nguyễn Du (Long Xuyên)',
    area: 'Long Xuyên',
    bestTime: '16:00 – 17:30 (hoàng hôn)',
    outfitTip: 'Áo dài, váy nhẹ hoặc đồ dạo phố vintage',
    coords: { lat: 10.386391, lng: 105.435184 },
  },
  {
    id: 'lx-pho-dem',
    name: 'Phố đi bộ / Cafe đèn đêm Long Xuyên',
    area: 'Long Xuyên',
    bestTime: '18:00 – 20:00 (bokeh đèn ấm)',
    outfitTip: 'Áo khoác denim, blazer, tone đen – trắng nổi bật',
    coords: { lat: 10.3829, lng: 105.4395 },
  },
  {
    id: 'lx-san-the-thao',
    name: 'Sân cầu lông / Sân bóng Long Xuyên',
    area: 'Long Xuyên',
    bestTime: '16:00 – 18:00 (hoặc đèn sân tối)',
    outfitTip: 'Đồ thể thao đồng đội, băng đô, giày sneaker',
    coords: { lat: 10.3775, lng: 105.4422 },
  },
];

export type QuizGroupSize = 'solo' | 'duo_squad' | 'class';
export type QuizVibe = 'casual' | 'night_reels' | 'sport' | 'yearbook';
export type QuizBudget = 'low' | 'mid' | 'high';

export function recommendPackageFromQuiz(
  groupSize: QuizGroupSize,
  vibe: QuizVibe,
  budget: QuizBudget,
): { packageId: string; reason: string } {
  if (vibe === 'sport') {
    return {
      packageId: groupSize === 'class' ? 'sport-match' : 'sport-action',
      reason: 'Gói chuyên bắt nét chuyển động tốc độ cao trên sân đấu.',
    };
  }
  if (groupSize === 'class' || vibe === 'yearbook') {
    return {
      packageId: budget === 'low' ? 'group-mini' : 'class-yearbook',
      reason:
        budget === 'low'
          ? 'Tối ưu chi phí chia đầu người cho nhóm nhỏ 5–8 bạn.'
          : 'Đầy đủ ảnh tập thể + ảnh lẻ từng bạn cho cả lớp.',
    };
  }
  if (groupSize === 'duo_squad') {
    if (vibe === 'night_reels') {
      return {
        packageId: 'photo-reels-combo',
        reason: 'Có cả bộ ảnh lẫn clip Reels bắt trend để đăng TikTok.',
      };
    }
    return {
      packageId: budget === 'low' ? 'duo-pack' : 'squad-trio',
      reason: 'Chụp chung + ảnh chân dung riêng từng thành viên.',
    };
  }
  // Solo
  if (vibe === 'night_reels') {
    return {
      packageId: budget === 'high' ? 'photo-reels-combo' : 'solo-night',
      reason: 'Tối ưu chụp đêm quán cafe / phố đèn và quay dựng clip dọc.',
    };
  }
  if (budget === 'low') {
    return {
      packageId: 'solo-basic',
      reason: 'Gói tiết kiệm nhất cho học sinh muốn thử bộ ảnh nhanh gọn.',
    };
  }
  if (budget === 'high') {
    return {
      packageId: 'solo-pro',
      reason: 'Nhiều thời gian đổi 2–3 trang phục & 12 ảnh retouch kỹ.',
    };
  }
  return {
    packageId: 'solo-plus',
    reason: 'Gói được học sinh – sinh viên chọn nhiều nhất (cân bằng giá & số ảnh).',
  };
}
