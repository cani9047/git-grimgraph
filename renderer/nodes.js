'use strict';
// How each theme draws the graph: line width, corner style and commit shapes.
const G={ink:{w:2,e:'curve'},metro:{w:5.5,e:'diag'},pcb:{w:2.6,e:'diag'},cartridge:{w:4,e:'step'},sashiko:{w:3,e:'curve',dash:'7 5'},riso:{w:5,e:'curve'},fuji:{w:2.6,e:'curve'},amethyst:{w:2.4,e:'diag'}};
function node(t,k,X,Y){const C='var(--c)',B='var(--bg)';
 if(t==='metro')return k==='head'?`<circle cx="${X}" cy="${Y}" r="9.5" fill="var(--text)"/><circle cx="${X}" cy="${Y}" r="5" fill="#ffd35c"/>`:k==='merge'?`<circle cx="${X}" cy="${Y}" r="7.5" fill="#fff" stroke="var(--text)" stroke-width="2.6"/><circle cx="${X}" cy="${Y}" r="2.6" fill="var(--text)"/>`:`<circle cx="${X}" cy="${Y}" r="5" fill="#fff" stroke="var(--text)" stroke-width="2.2"/>`;
 if(t==='pcb')return k==='head'?`<path d="M${X-4} ${Y-9.5}h8l5.5 5.5v8l-5.5 5.5h-8l-5.5-5.5v-8z" fill="${C}"/><circle cx="${X}" cy="${Y}" r="4" fill="${B}"/>`:k==='merge'?`<rect x="${X-6.5}" y="${Y-6.5}" width="13" height="13" fill="${C}"/><circle cx="${X}" cy="${Y}" r="2.8" fill="${B}"/>`:`<circle cx="${X}" cy="${Y}" r="6" fill="${C}"/><circle cx="${X}" cy="${Y}" r="2.5" fill="${B}"/>`;
 if(t==='cartridge'){const q=(r,f)=>`<rect x="${X-r}" y="${Y-r}" width="${2*r}" height="${2*r}" fill="${f}" shape-rendering="crispEdges"/>`;return k==='head'?q(10,'var(--text)')+q(7,B)+q(4,C):k==='merge'?q(7,C)+q(3,B):q(5,C)}
 if(t==='sashiko'){const st=(r,n)=>Array.from({length:n},(_,i)=>{const a=Math.PI*2*i/n-Math.PI/2;return `M${(X+Math.cos(a)*r*.32).toFixed(1)} ${(Y+Math.sin(a)*r*.32).toFixed(1)}L${(X+Math.cos(a)*r).toFixed(1)} ${(Y+Math.sin(a)*r).toFixed(1)}`}).join('');
  return k==='head'?`<circle cx="${X}" cy="${Y}" r="11" fill="var(--sel)"/><path d="${st(10.5,8)}" stroke="${C}" stroke-width="2.4" stroke-linecap="round"/>`:k==='merge'?`<circle cx="${X}" cy="${Y}" r="8" fill="${B}"/><path d="${st(8,6)}" stroke="${C}" stroke-width="2.2" stroke-linecap="round"/>`:`<circle cx="${X}" cy="${Y}" r="6.5" fill="${B}"/><path d="M${X-4} ${Y-4}l8 8M${X+4} ${Y-4}l-8 8" stroke="${C}" stroke-width="2.6" stroke-linecap="round"/>`}
 if(t==='fuji'){const pt=(r,n,o)=>Array.from({length:n},(_,i)=>{const a=2*Math.PI*i/n-Math.PI/2;return `<circle cx="${(X+Math.cos(a)*o).toFixed(1)}" cy="${(Y+Math.sin(a)*o).toFixed(1)}" r="${r}" fill="${C}"/>`}).join('');
  return k==='head'?`<circle cx="${X}" cy="${Y}" r="11" fill="${B}"/>`+pt(4,5,5.6)+`<circle cx="${X}" cy="${Y}" r="2.8" fill="#ffd96b"/>`:k==='merge'?`<circle cx="${X}" cy="${Y}" r="8" fill="${B}"/>`+pt(3.6,3,3.9):`<path d="M${X} ${Y-7}c6 5 6 12 0 13c-6-1-6-8 0-13z" fill="${C}" stroke="${B}" stroke-width="1.4"/>`}
 if(t==='amethyst'){const gem=(r,f)=>`<path d="M${X} ${Y-r}L${X+r*.8} ${Y-r*.35}V${Y+r*.35}L${X} ${Y+r}L${X-r*.8} ${Y+r*.35}V${Y-r*.35}z" fill="${f}" stroke="${B}" stroke-width="1.4"/>`,fac=r=>`<path d="M${X-r*.8} ${Y-r*.35}L${X} ${Y}L${X+r*.8} ${Y-r*.35}M${X} ${Y}V${Y+r}" fill="none" stroke="${B}" stroke-width="1.3"/>`;
  return k==='head'?gem(12.5,'var(--text)')+gem(10,C)+fac(10):k==='merge'?gem(9,C)+gem(4.5,B):gem(7.5,C)+fac(7.5)}
 if(t==='riso')return k==='head'?`<circle cx="${X}" cy="${Y}" r="10.5" fill="#ff8fbd"/><circle cx="${X+2.5}" cy="${Y+1.5}" r="7" fill="${C}"/>`:k==='merge'?`<circle cx="${X-2.5}" cy="${Y}" r="6.5" fill="${C}"/><circle cx="${X+3.5}" cy="${Y}" r="6.5" fill="#ff8fbd" style="mix-blend-mode:multiply"/>`:`<circle cx="${X}" cy="${Y}" r="6.5" fill="${C}"/>`;
 return k==='head'?`<circle cx="${X}" cy="${Y}" r="9" fill="var(--bg)"/><circle class="dotn" cx="${X}" cy="${Y}" r="4"/><circle class="sigil" cx="${X}" cy="${Y}" r="7.5"/><path class="sigil" d="M${X} ${Y-10.5}v3M${X} ${Y+7.5}v3M${X-10.5} ${Y}h3M${X+7.5} ${Y}h3"/>`:`<circle class="${k==='merge'?'merge':'dotn'}" cx="${X}" cy="${Y}" r="${k==='merge'?4.6:5}"/>`}

function layout(list){
  const lanes=[],row={},edges=[];let hue=0,max=0;
  list.forEach((c,i)=>row[c.id]=i);
  const free=()=>{let k=lanes.findIndex(l=>!l);return k<0?lanes.length:k};
  list.forEach((c,i)=>{
    let k=lanes.findIndex(l=>l&&l.id===c.id);
    if(k<0){k=free();lanes[k]={id:c.id,hue:c.id==='wip'?0:hue++}}
    const mine=lanes[k];c.lane=k;c.hue=mine.hue;
    lanes.forEach((l,j)=>{if(l&&l.id===c.id)lanes[j]=null});
    c.parents.forEach((p,n)=>{
      let e=n?lanes.findIndex(l=>l&&l.id===p):k;
      if(n===0)lanes[k]={id:p,hue:c.id==='wip'?(hue=Math.max(hue,1),0):mine.hue};
      else if(e<0){e=free();lanes[e]={id:p,hue:hue++}}
      edges.push({from:i,a:k,e,to:row[p],p,hue:lanes[e].hue,wip:c.id==='wip'});
    });
    max=Math.max(max,lanes.length);
  });
  return{edges,max};
}
