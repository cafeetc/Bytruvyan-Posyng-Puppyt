// Freeze the visible rig synchronously, before the next pointer sample changes it.
export async function captureTaffyStage(stage: SVGSVGElement): Promise<string> {
  const { width, height } = stage.getBoundingClientRect();
  const copy = stage.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  const svg = new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svg);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const bitmap = document.createElement('canvas');
    const scale = Math.min(1, 720 / Math.max(width, height));
    bitmap.width = Math.max(1, Math.round(width * scale));
    bitmap.height = Math.max(1, Math.round(height * scale));
    const ctx = bitmap.getContext('2d')!;
    ctx.fillStyle = getComputedStyle(stage.parentElement!).backgroundColor;
    ctx.fillRect(0, 0, bitmap.width, bitmap.height);
    ctx.drawImage(image, 0, 0, bitmap.width, bitmap.height);
    return bitmap.toDataURL('image/webp', 0.8);
  } finally { URL.revokeObjectURL(url); }
}
