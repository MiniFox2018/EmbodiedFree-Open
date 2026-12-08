import type { RssFeedSourceConfig } from './types';

/** Video, report, and podcast feeds moved out of the academic channel. */
export const RETIRED_MEDIA_RSS_IDS = new Set<number>([18, 19, 20, 23, 24, 25, 26, 27, 28, 36, 127, 146]);

export const RETIRED_MEDIA_RSS_KEYS = new Set<string>([
  'rss-18', 'rss-19', 'rss-20', 'rss-23', 'rss-24', 'rss-25', 'rss-26', 'rss-27',
  'rss-28', 'rss-36', 'rss-127', 'rss-146',
]);

/** Investigative report feeds removed from 报告. */
export const RETIRED_REPORT_RSS_IDS = new Set<number>([80, 81, 82, 83, 84, 123, 139, 144]);

export const RETIRED_REPORT_RSS_KEYS = new Set<string>([
  'rss-80', 'rss-81', 'rss-82', 'rss-83', 'rss-84', 'rss-123', 'rss-139', 'rss-144',
]);

/** Hardware tactile feeds removed from 灵巧触觉. The arXiv dexterous/visuotactile stream stays. */
export const RETIRED_TACTILE_RSS_IDS = new Set<number>([2, 169, 170, 171, 175]);

export const RETIRED_TACTILE_RSS_KEYS = new Set<string>([
  'rss-2', 'rss-leap-hand', 'rss-anyskin', 'rss-meta-digit', 'rss-gelsight-lab',
]);

/** Built-in RSS feeds formerly categorized as 开源工程. */
export const RETIRED_OSS_RSS_IDS = new Set<number>([
  17, 63, 64, 65, 66, 68, 71, 85, 90, 92, 96, 97, 101, 103, 104, 105, 106, 107,
  108, 109, 122, 128, 130, 132, 136, 142, 149, 150, 156, 157, 158, 159, 160, 161,
  162, 163, 164, 165, 168,
]);

export const RETIRED_OSS_RSS_KEYS = new Set<string>([
  'rss-17', 'rss-63', 'rss-64', 'rss-65', 'rss-66', 'rss-68', 'rss-71', 'rss-85',
  'rss-90', 'rss-92', 'rss-96', 'rss-97', 'rss-101', 'rss-103', 'rss-104', 'rss-105',
  'rss-106', 'rss-107', 'rss-108', 'rss-109', 'rss-122', 'rss-128', 'rss-130',
  'rss-132', 'rss-136', 'rss-142', 'rss-149', 'rss-150', 'rss-156', 'rss-157',
  'rss-158', 'rss-159', 'rss-160', 'rss-161', 'rss-162', 'rss-163', 'rss-164',
  'rss-165', 'rss-168',
]);

/** Built-in RSS feeds formerly categorized as 实验室. */
export const RETIRED_LAB_RSS_IDS = new Set<number>([
  1, 13, 16, 50, 51, 52, 53, 54, 55, 56, 67, 69, 70, 73, 74, 75, 76, 77, 78, 79,
  86, 87, 88, 89, 91, 93, 94, 95, 98, 99, 102, 110, 111, 112, 113, 114, 115, 116,
  117, 118, 119, 120, 121, 124, 125, 126, 129, 131, 133, 134, 135, 137, 138, 140,
  141, 143, 147, 148, 151, 152, 153, 154, 155, 166, 167, 173,
]);

export const RETIRED_LAB_RSS_KEYS = new Set<string>([
  'rss-1', 'rss-13', 'rss-16', 'rss-50', 'rss-51', 'rss-52', 'rss-53', 'rss-54',
  'rss-55', 'rss-56', 'rss-67', 'rss-69', 'rss-70', 'rss-73', 'rss-74', 'rss-75',
  'rss-76', 'rss-77', 'rss-78', 'rss-79', 'rss-86', 'rss-87', 'rss-88', 'rss-89',
  'rss-91', 'rss-93', 'rss-94', 'rss-95', 'rss-98', 'rss-99', 'rss-102', 'rss-110',
  'rss-111', 'rss-112', 'rss-113', 'rss-114', 'rss-115', 'rss-116', 'rss-117',
  'rss-118', 'rss-119', 'rss-120', 'rss-121', 'rss-124', 'rss-125', 'rss-126',
  'rss-129', 'rss-131', 'rss-133', 'rss-134', 'rss-135', 'rss-137', 'rss-138',
  'rss-140', 'rss-141', 'rss-143', 'rss-147', 'rss-148', 'rss-151', 'rss-152',
  'rss-153', 'rss-154', 'rss-155', 'rss-166', 'rss-167', 'rss-baidu-ernie',
]);

export function isRetiredLabRssSource(
  source: Pick<RssFeedSourceConfig, 'id' | 'key' | 'category' | 'removable'>
): boolean {
  if (source.removable) return false;
  return source.category === '实验室' ||
    source.category === '开源工程' ||
    RETIRED_LAB_RSS_IDS.has(source.id) ||
    RETIRED_OSS_RSS_IDS.has(source.id) ||
    RETIRED_TACTILE_RSS_IDS.has(source.id) ||
    RETIRED_REPORT_RSS_IDS.has(source.id) ||
    RETIRED_MEDIA_RSS_IDS.has(source.id) ||
    RETIRED_LAB_RSS_KEYS.has(source.key) ||
    RETIRED_OSS_RSS_KEYS.has(source.key) ||
    RETIRED_TACTILE_RSS_KEYS.has(source.key) ||
    RETIRED_REPORT_RSS_KEYS.has(source.key) ||
    RETIRED_MEDIA_RSS_KEYS.has(source.key);
}
