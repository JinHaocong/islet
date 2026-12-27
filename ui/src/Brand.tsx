import island from './assets/island.png';

export function IsletWordmark() {
  return <span className="islet-wordmark">Islet</span>;
}

/** 插画不传达状态，读屏和键盘导航可直接跳过。尺寸预留给尚未解码的图片。 */
export function IsletIsland() {
  return <img className="islet-island" src={island} width={1860} height={845} alt="" draggable={false} />;
}
