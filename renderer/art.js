'use strict';
// Icons, the logo, and the two layout thumbnails.
const I={
 repo:'<path d="M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2z"/><path d="M5 17a2 2 0 0 1 2-2h11"/>',
 branch:'<circle cx="7" cy="5" r="2"/><circle cx="7" cy="19" r="2"/><circle cx="17" cy="8" r="2"/><path d="M7 7v10M17 10c0 4-10 2-10 6"/>',
 merge:'<circle cx="7" cy="5" r="2"/><circle cx="7" cy="19" r="2"/><circle cx="17" cy="15" r="2"/><path d="M7 7v10M7 7c0 5 10 2 10 6"/>',
 up:'<path d="M12 20V5M6 11l6-6 6 6"/>',down:'<path d="M12 4v15M6 13l6 6 6-6"/>',
 sync:'<path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5"/>',
 stash:'<path d="M4 13h5l1 3h4l1-3h5M4 13l3-8h10l3 8v6H4z"/>',commit:'<circle cx="12" cy="12" r="4"/><path d="M2 12h6M16 12h6"/>',
 right:'<path d="M9 6l6 6-6 6"/>',left:'<path d="M19 12H5M11 6l-6 6 6 6"/>',below:'<path d="M6 9l6 6 6-6"/>',
 blank:'',lock:'<rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/>',
 plus:'<path d="M12 5v14M5 12h14"/>',
 close:'<path d="M6 6l12 12M18 6L6 18"/>',
 check:'<path d="M5 13l4.500 4.500L19 7"/>',
 trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
 rebase:'<circle cx="6" cy="5" r="2.4"/><circle cx="6" cy="19" r="2.4"/><circle cx="17" cy="9" r="2.4"/><path d="M6 7.5v9M17 11.5c0 4-4 7.5-8.500 7.5"/>',
 pick:'<circle cx="12" cy="9" r="4"/><path d="M12 13v8M8 17h8"/>',undo:'<path d="M4 9h10a5 5 0 0 1 0 10H9M8 5L4 9l4 4"/>'};
const ic=n=>`<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;
const LOGO='<svg viewBox="0 0 256 256" width="24" height="24"><path d="M36 40Q36 14 62 14H226V206H66Q36 206 36 226z" fill="#50308f"/><path d="M36 40Q36 14 62 14H70V206H66Q36 206 36 226z" fill="#33195f"/><path d="M36 222Q36 206 62 206H226V242H62Q36 242 36 222z" fill="#efe3c8"/><path d="M36 224Q36 250 62 250H226V236H62Q50 236 50 224z" fill="#33195f"/><path d="M146 26C80 66 80 154 146 194C212 154 212 66 146 26z" fill="#1a0d33" stroke="#e9c069" stroke-width="16" stroke-linejoin="round"/><circle cx="146" cy="110" r="27" fill="#d8394f"/></svg>';
const BIG=`<svg viewBox="0 0 256 256" aria-hidden="true"><path d="M52 34Q52 18 68 18H206V226H68Q52 226 52 242z" fill="#33195f"/>
<path d="M66 214H214V238H68Q54 238 54 226Q54 214 66 214z" fill="#efe3c8"/><path d="M66 221H212M64 228H212" stroke="#cdb98f" stroke-width="2.4"/>
<path d="M52 226Q52 246 70 246H216V237H70Q61 237 61 226Q61 215 70 215H52z" fill="#33195f"/>
<path d="M52 34Q52 16 70 16H208Q214 16 214 22V210Q214 216 208 216H70Q58 216 52 226z" fill="#50308f"/>
<path d="M52 34Q52 16 70 16H78V216H70Q58 216 52 226z" fill="#33195f"/>
<rect x="48" y="52" width="32" height="11" rx="3" fill="#a87a2c"/><rect x="48" y="52" width="32" height="5" rx="2.5" fill="#e9c069"/><rect x="48" y="104" width="32" height="11" rx="3" fill="#a87a2c"/><rect x="48" y="104" width="32" height="5" rx="2.5" fill="#e9c069"/><rect x="48" y="156" width="32" height="11" rx="3" fill="#a87a2c"/><rect x="48" y="156" width="32" height="5" rx="2.5" fill="#e9c069"/>
<rect x="90" y="28" width="112" height="176" fill="none" stroke="#6f4bb8" stroke-width="2.5"/>
<g transform="translate(214 16) scale(-1 1)"><path d="M0 0H34C30 12 26 13 22 14C17 16 16 17 14 22C13 26 12 30 0 34z" fill="#e9c069"/><circle cx="9" cy="9" r="3" fill="#a87a2c"/></g><g transform="translate(214 216) scale(-1 -1)"><path d="M0 0H34C30 12 26 13 22 14C17 16 16 17 14 22C13 26 12 30 0 34z" fill="#e9c069"/><circle cx="9" cy="9" r="3" fill="#a87a2c"/></g><path d="M143 42V60M143 172V190" fill="none" stroke="#e9c069" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M143 58C96 88 96 144 143 174C190 144 190 88 143 58z" fill="#1a0d33"/>
<path d="M143 58C96 88 96 144 143 174M143 58C190 88 190 144 143 174" fill="none" stroke="#e9c069" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="143" cy="116" r="22" fill="#d8394f"/><circle cx="143" cy="116" r="22" fill="none" stroke="#e9c069" stroke-width="3"/>
<path d="M143 97C151 108 151 124 143 135C135 124 135 108 143 97z" fill="#1a0d33"/><circle cx="135" cy="107" r="3.4" fill="#fff"/>
<circle cx="143" cy="58" r="9" fill="#e9c069"/><circle cx="143" cy="174" r="9" fill="#e9c069"/><circle cx="143" cy="40" r="5.5" fill="#e9c069"/><circle cx="143" cy="192" r="5.5" fill="#e9c069"/>
<path d="M105 74L98 66M96 96L86 91M96 136L86 141M105 158L98 166" fill="none" stroke="#e9c069" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="M181 74L188 66M181 158L188 166" fill="none" stroke="#e9c069" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M190 105H224V127H190L183 116z" fill="#a87a2c"/><path d="M190 105H224V113H187z" fill="#e9c069"/><circle cx="210" cy="117" r="4" fill="#1a0d33"/></svg>`;
const mini=k=>{const L=(x,y,w,c='var(--line)',h=5)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.5" fill="${c}"/>`;let s='';
  const G=(x,y,st)=>`<path d="M${x} ${y}v${st*5}M${x} ${y+st}c0 ${st/2} 12 ${st/2} 12 ${st}v${st}c0 ${st/2}-12 ${st/2}-12 ${st}" fill="none" stroke-width="2" stroke="var(--g0)"/>`+[0,1,2,3,4,5].map(i=>`<circle cx="${x+(i==2||i==3?12:0)}" cy="${y+i*st}" r="3.4" fill="var(--g${i==2||i==3?1:0})"/>`).join('');
  if(k==='simple'){s=`<path d="M0 34h400M130 34v186M130 0v34M240 0v34" stroke="var(--line)"/>`+`<path d="M282 34v186" stroke="var(--line)"/>`+G(300,54,24)+[0,1,2,3,4,5].map(i=>L(326,52+i*24,[56,44,60,38,52,46][i],'var(--dim)',4)).join('')+L(14,14,70,'var(--dim)')+L(144,14,60,'var(--dim)')+L(254,14,80,'var(--accent)');
    for(let i=0;i<4;i++)s+=`<rect x="12" y="${48+i*20}" width="9" height="9" rx="2" fill="${i<2?'var(--accent)':'var(--line)'}"/>`+L(28,50+i*20,[70,54,80,62][i],'var(--dim)');
    s+=`<rect x="12" y="150" width="106" height="24" rx="4" fill="var(--raise)"/><rect x="12" y="184" width="106" height="20" rx="4" fill="var(--accent)"/><rect x="131" y="76" width="150" height="16" fill="var(--del)"/><rect x="131" y="94" width="150" height="34" fill="var(--add)"/>`;
    [56,81,100,115,140,158].forEach((y,i)=>s+=L(150,y,[70,90,112,84,60,30][i],i==1?'var(--del-t)':i==2||i==3?'var(--add-t)':'var(--faint)',4))}
  else{s=`<path d="M0 30h400M90 30v190M90 134h310M200 134v86" stroke="var(--line)"/>`;for(let i=0;i<7;i++)s+=`<rect x="${14+i*28}" y="9" width="13" height="13" rx="3" fill="${i?'var(--dim)':'var(--accent)'}"/>`;
    for(let i=0;i<8;i++)s+=L(14,44+i*18,[40,52,60,36,48,30,34,50][i],i==1?'var(--accent)':'var(--dim)');
    s+=G(106,43,16);for(let i=0;i<6;i++)s+=L(134,41+i*16,[130,100,150,90,120,110][i],'var(--dim)',4)+L(330,41+i*16,24,'var(--line)',4)+L(366,41+i*16,22,'var(--line)',4);
    for(let i=0;i<4;i++)s+=L(102,146+i*17,[70,56,80,60][i],'var(--dim)');s+=`<rect x="201" y="154" width="199" height="28" fill="var(--add)"/>`;[143,158,171,192].forEach((y,i)=>s+=L(214,y,[80,120,96,70][i],i==1||i==2?'var(--add-t)':'var(--faint)',4))}
  return `<svg viewBox="0 0 400 220" aria-hidden="true">${s}</svg>`};
