// Where each built-in map is. Used by the map picker and by scripts/build-course-pages.mjs,
// where `slug` is part of a public URL: do not change one once it is deployed.

export const REGIONS = Object.freeze({
  north: { ja: '北海道・東北', en: 'Hokkaido & Tohoku', zh: '北海道・东北' },
  kanto: { ja: '関東', en: 'Kanto', zh: '关东' },
  chubu: { ja: '中部', en: 'Chubu', zh: '中部' },
  kansai: { ja: '近畿', en: 'Kansai', zh: '近畿' },
  west: { ja: '中国・四国', en: 'Chugoku & Shikoku', zh: '中国・四国地区' },
  kyushu: { ja: '九州・沖縄', en: 'Kyushu & Okinawa', zh: '九州・冲绳' },
});

// In the usual north-to-south order.
export const PREFECTURES = Object.freeze({
  hokkaido: { region: 'north', ja: '北海道', en: 'Hokkaido', zh: '北海道' },
  miyagi: { region: 'north', ja: '宮城', en: 'Miyagi', zh: '宫城' },
  ibaraki: { region: 'kanto', ja: '茨城', en: 'Ibaraki', zh: '茨城' },
  saitama: { region: 'kanto', ja: '埼玉', en: 'Saitama', zh: '埼玉' },
  chiba: { region: 'kanto', ja: '千葉', en: 'Chiba', zh: '千叶' },
  tokyo: { region: 'kanto', ja: '東京', en: 'Tokyo', zh: '东京' },
  kanagawa: { region: 'kanto', ja: '神奈川', en: 'Kanagawa', zh: '神奈川' },
  niigata: { region: 'chubu', ja: '新潟', en: 'Niigata', zh: '新潟' },
  gifu: { region: 'chubu', ja: '岐阜', en: 'Gifu', zh: '岐阜' },
  shizuoka: { region: 'chubu', ja: '静岡', en: 'Shizuoka', zh: '静冈' },
  aichi: { region: 'chubu', ja: '愛知', en: 'Aichi', zh: '爱知' },
  mie: { region: 'chubu', ja: '三重', en: 'Mie', zh: '三重' },
  kyoto: { region: 'kansai', ja: '京都', en: 'Kyoto', zh: '京都' },
  osaka: { region: 'kansai', ja: '大阪', en: 'Osaka', zh: '大阪' },
  hyogo: { region: 'kansai', ja: '兵庫', en: 'Hyogo', zh: '兵库' },
  nara: { region: 'kansai', ja: '奈良', en: 'Nara', zh: '奈良' },
  hiroshima: { region: 'west', ja: '広島', en: 'Hiroshima', zh: '广岛' },
  tokushima: { region: 'west', ja: '徳島', en: 'Tokushima', zh: '德岛' },
  kagawa: { region: 'west', ja: '香川', en: 'Kagawa', zh: '香川' },
  fukuoka: { region: 'kyushu', ja: '福岡', en: 'Fukuoka', zh: '福冈' },
  nagasaki: { region: 'kyushu', ja: '長崎', en: 'Nagasaki', zh: '长崎' },
  kagoshima: { region: 'kyushu', ja: '鹿児島', en: 'Kagoshima', zh: '鹿儿岛' },
  okinawa: { region: 'kyushu', ja: '沖縄', en: 'Okinawa', zh: '冲绳' },
});

// `aliases` holds other names people search for, such as the nearest city. They are not shown.
export const MAP_PLACES = Object.freeze({
  神奈川県免許センター四輪: { slug: 'kanagawa-car', prefecture: 'kanagawa' },
  神奈川県免許センターバイク: { slug: 'kanagawa-motorcycle', prefecture: 'kanagawa' },
  三重県運転免許センター: { slug: 'mie', prefecture: 'mie' },
  京都ニュードライバー: { slug: 'kyoto-new-driver', prefecture: 'kyoto' },
  東京府中運転免許試験場: { slug: 'fuchu', prefecture: 'tokyo' },
  東京都鮫洲運転免許試験場: { slug: 'samezu', prefecture: 'tokyo' },
  大阪門真運転免許試験場: { slug: 'kadoma', prefecture: 'osaka' },
  沖縄運転免許試験場: { slug: 'okinawa', prefecture: 'okinawa' },
  札幌運転免許センター: { slug: 'sapporo', prefecture: 'hokkaido' },
  岐阜市三田洞: { slug: 'gifu-mitahora', prefecture: 'gifu' },
  埼玉県警察運転免許センター: { slug: 'saitama', prefecture: 'saitama' },
  千葉幕張免許センター四輪: { slug: 'makuhari-car', prefecture: 'chiba' },
  千葉幕張免許センター二輪: { slug: 'makuhari-motorcycle', prefecture: 'chiba' },
  広島県免許センター: { slug: 'hiroshima', prefecture: 'hiroshima' },
  香川県高松市免許センター: { slug: 'takamatsu', prefecture: 'kagawa' },
  徳島県免許センター: { slug: 'tokushima', prefecture: 'tokushima' },
  大阪光明池運転免許試験場: { slug: 'komyoike', prefecture: 'osaka' },
  福岡県自動車運転免許試験場: { slug: 'fukuoka', prefecture: 'fukuoka' },
  京都府自動車運転免許試験場: { slug: 'kyoto', prefecture: 'kyoto' },
  宮城県警察運転免許センター: { slug: 'miyagi', prefecture: 'miyagi' },
  愛知県名古屋市平針運転免許試験場: { slug: 'hirabari', prefecture: 'aichi' },
  長崎県大村市運転免許試験場: { slug: 'nagasaki-omura', prefecture: 'nagasaki' },
  鹿児島県運転免許試験場: { slug: 'kagoshima', prefecture: 'kagoshima' },
  福岡県筑豊自動車運転免許試験場: { slug: 'chikuho', prefecture: 'fukuoka' },
  静岡県はいなん自動車学校: { slug: 'shizuoka-hainan', prefecture: 'shizuoka' },
  新潟県運転免許センター長岡支所: { slug: 'nagaoka', prefecture: 'niigata' },
  東三河運転免許センター: { slug: 'higashi-mikawa', prefecture: 'aichi' },
  奈良県警察本部運転免許センター: { slug: 'nara', prefecture: 'nara' },
  兵庫県警察本部運転免許試験場: { slug: 'akashi', prefecture: 'hyogo' },
  茨城県警察運転免許センター: { slug: 'ibaraki', prefecture: 'ibaraki', aliases: '水戸 水户 みと Mito 茨城町 Ibaraki-machi いばらき' },
});

// Maps that turned out to show the same place as another one. Old links and saved settings
// that name them open the other; their pages are redirected in firebase.json.
export const MERGED_MAPS = Object.freeze({
  岐阜県長良川自動車運転免許試験場: '岐阜市三田洞',
});

export const currentMapId = (id) => (Object.hasOwn(MERGED_MAPS, id) ? MERGED_MAPS[id] : id);

const plain = (value) => String(value).normalize('NFKC').toLowerCase();

// ids narrowed by prefecture and by words that may be in any of the three languages.
export function filterMaps(ids, { prefecture = '', query = '', label = (id) => id } = {}) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return ids.filter((id) => {
    const place = MAP_PLACES[id];
    if (prefecture && place?.prefecture !== prefecture) return false;
    const names = place ? PREFECTURES[place.prefecture] : {};
    const region = place ? REGIONS[names.region] : {};
    const text = plain([id, label(id), place?.slug, place?.aliases, names.ja, names.en, names.zh, region.ja, region.en, region.zh].join(' '));
    return words.every((word) => text.includes(word));
  });
}
