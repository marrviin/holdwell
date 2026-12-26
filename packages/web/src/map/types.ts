/** 长三角市值迁徙 · 数据结构 */

export interface MapCity {
  /** 城市名，与 months[].mv 的 key 一致（含或不含“市”，沿用数据源原样） */
  city: string;
  /** 经度 */
  x: number;
  /** 纬度 */
  y: number;
  /** 上市公司家数 */
  n: number;
}

export interface MapMonth {
  /** YYYY-MM */
  date: string;
  /** 该月最后一个交易日 YYYY-MM-DD */
  full: string;
  /** 城市名 → 该月 A 股总市值（亿元） */
  mv: Record<string, number>;
}

/** 一个省/市的边界：polygons[poly][ring][point] = [lng, lat] */
export type MapGeoPoly = [number, number][][];

export interface MapGeoRegion {
  p: string;
  g: MapGeoPoly[];
}

export interface MapData {
  /** [西, 南, 东, 北] */
  bbox: [number, number, number, number];
  cities: MapCity[];
  months: MapMonth[];
}
