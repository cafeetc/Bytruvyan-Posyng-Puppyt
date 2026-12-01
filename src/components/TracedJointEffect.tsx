import React from 'react';
import library from '../data/tracedAssetLibrary.json';
import { resolveBooleanTone } from '../utils/booleanPalette';

/** Effect instances reuse authored paths and dots, never synthesized joint geometry. */
export function TracedJointEffect({ x=0, y=0, radius=5, opacity=1, darkMode=false,
  greyscaleMode=false, source='19' }: {
  x?:number; y?:number; radius?:number; opacity?:number; darkMode?:boolean;
  greyscaleMode?:boolean; source?:'19'|'5';
}) {
  const centerY=source==='19' ? 456 : 545;
  const shapes = React.useMemo(() => library[source].map(({tag,attrs},index)=>React.createElement(tag,{
    ...attrs, key:index, fill:resolveBooleanTone(attrs['data-tone'],{darkMode,greyscaleMode}),
  })), [source,darkMode,greyscaleMode]);
  return <g data-traced-effect-source={`Front.Puppyt-${source}.png`} pointerEvents="none"
    opacity={opacity} transform={`translate(${x} ${y}) scale(${radius/35}) translate(-327 -${centerY})`}>
    {shapes}
  </g>;
}
