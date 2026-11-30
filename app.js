/*
 * Dum AI — game + application logic
 *
 * ES module. Imports { t, applyStaticI18n } from ./i18n.js and translates the
 * static markup on boot. All user-facing strings go through t(); AI prompt
 * strings intentionally remain English.
 *
 * Game: dum (dam) draughts rules — the variant played in Singapore and
 * Malaysia on an 8x8 board. Men step one square diagonally forward; every
 * capture is compulsory, must continue along a multi-jump chain while
 * captures exist, and a missed or declined capture forfeits the piece.
 * Men crowned on the far row become kings that fly along the whole diagonal
 * and may capture backwards. Playable offline against the built-in engine.
 *
 * Optional AI opponent via OpenAI-compatible endpoint; every AI move is
 * validated against the legal move list before being applied.
 * Storage: localStorage key 'dum-ai'.
 */

import { t, applyStaticI18n } from './i18n.js';
const AI_LANG_NAME={en:'English',zh:'Chinese',hi:'Hindi',es:'Spanish',fr:'French',id:'Indonesian',pt:'Portuguese',ru:'Russian',ar:'Arabic',ja:'Japanese',ko:'Korean',vn:'Vietnamese'}[(document.documentElement.lang||'en').slice(0,2).toLowerCase()]||'English';
const AI_LANG_NOTE='\nWrite the "thought" field in '+AI_LANG_NAME+'.';


applyStaticI18n();


(function(){
'use strict';

/* ===== RULES START ===== */
const FILES='abcdefgh';
const MATE=100000;
const MAN=100, KING=185;
const DIRS=[[1,1],[1,-1],[-1,1],[-1,-1]];

let pieceSeq=0;
function nid(){ return 'd'+(++pieceSeq); }
function other(c){ return c==='white'?'black':'white'; }
function onBoard(x,y){ return x>=0&&x<8&&y>=0&&y<8; }
function sq(i){ return FILES[i%8]+(8-((i/8)|0)); }
function sqIndex(s){ return (8-Number(s[1]))*8+FILES.indexOf(s[0]); }
/* Dum uses the dark parity squares on an 8x8 board. */
function playable(i){ const x=i%8, y=(i/8)|0; return ((x+y)%2)===1; }
function crownRow(c){ return c==='white' ? 0 : 7; }
function fwd(c){ return c==='white' ? -1 : 1; }

function initialState(){
  const cells=new Array(64).fill(null);
  for(let y=0;y<8;y++){
    for(let x=0;x<8;x++){
      const i=y*8+x;
      if(!playable(i)) continue;
      if(y<=2) cells[i]={k:false,c:'black',id:nid()};
      else if(y>=5) cells[i]={k:false,c:'white',id:nid()};
    }
  }
  return {cells:cells,turn:'white',half:0};
}

/* every landing square reachable by a capture from square i */
/* Kings scan along a diagonal to the first enemy, then land on any empty square past it. */
function jumpsFrom(st,i,color,king){
  const out=[];
  const x0=i%8, y0=(i/8)|0;
  for(let d=0;d<4;d++){
    const dx=DIRS[d][0], dy=DIRS[d][1];
    if(!king && dy!==fwd(color)) continue;
    let x=x0+dx, y=y0+dy;
    if(!onBoard(x,y)) continue;
    if(!king){
      const j=y*8+x, v=st.cells[j];
      if(!v || v.c===color) continue;
      const lx=x+dx, ly=y+dy;
      if(!onBoard(lx,ly)) continue;
      if(st.cells[ly*8+lx]) continue;
      out.push({to:ly*8+lx,cap:j});
      continue;
    }
    let victim=-1, vx=0, vy=0;
    while(onBoard(x,y)){
      const j=y*8+x;
      const v=st.cells[j];
      if(v){
        if(v.c===color) break;
        victim=j; vx=x; vy=y;
        break;
      }
      x+=dx; y+=dy;
    }
    if(victim<0) continue;
    let lx=vx+dx, ly=vy+dy;
    while(onBoard(lx,ly) && !st.cells[ly*8+lx]){
      out.push({to:ly*8+lx,cap:victim});
      lx+=dx; ly+=dy;
    }
  }
  return out;
}

/* extend a capture sequence until it cannot continue; only maximal chains count */
/* Recursion temporarily mutates the live board, then restores it after each branch. */
function chainFrom(st,color,king,i,start,caps,path,crowned,out){
  const jumps=jumpsFrom(st,i,color,king);
  if(!jumps.length){
    if(caps.length) out.push({from:start,to:i,path:path.slice(),caps:caps.slice(),crown:crowned});
    return;
  }
  const mover=st.cells[i];
  for(let k=0;k<jumps.length;k++){
    const j=jumps[k];
    const victim=st.cells[j.cap];
    st.cells[j.cap]=null;
    st.cells[i]=null;
    st.cells[j.to]=mover;
    /* A man crowned mid-chain continues as a king for the rest of that chain. */
    const nowKing = king || (j.to>>3)===crownRow(color);
    const justCrowned = !king && (j.to>>3)===crownRow(color);
    chainFrom(st,color,nowKing,j.to,start,caps.concat([j.cap]),path.concat([j.to]),crowned||justCrowned,out);
    st.cells[j.to]=null;
    st.cells[i]=mover;
    st.cells[j.cap]=victim;
  }
}

function capturesFor(st,i){
  const p=st.cells[i];
  if(!p || p.c!==st.turn) return [];
  const out=[];
  chainFrom(st,p.c,p.k,i,i,[],[],false,out);
  return out;
}

function allCaptures(st){
  const out=[];
  for(let i=0;i<64;i++){
    if(!st.cells[i]) continue;
    out.push.apply(out,capturesFor(st,i));
  }
  return out;
}

function pieceCaptures(st,i){
  const p=st.cells[i];
  if(!p) return false;
  /* Keep st.turn aligned with the probed piece while checking its captures. */
  const save=st.turn;
  st.turn=p.c;
  const res=jumpsFrom(st,i,p.c,p.k).length>0;
  st.turn=save;
  return res;
}

function simpleFor(st,i){
  const p=st.cells[i];
  if(!p || p.c!==st.turn) return [];
  const out=[];
  const x0=i%8, y0=(i/8)|0;
  if(!p.k){
    const dy=fwd(p.c);
    for(let s=-1;s<=1;s+=2){
      const x=x0+s, y=y0+dy;
      if(!onBoard(x,y)) continue;
      const j=y*8+x;
      if(st.cells[j]) continue;
      out.push({from:i,to:j,path:[j],caps:[],crown:(j>>3)===crownRow(p.c)});
    }
    return out;
  }
  for(let d=0;d<4;d++){
    let x=x0+DIRS[d][0], y=y0+DIRS[d][1];
    while(onBoard(x,y)){
      const j=y*8+x;
      if(st.cells[j]) break;
      out.push({from:i,to:j,path:[j],caps:[],crown:false});
      x+=DIRS[d][0]; y+=DIRS[d][1];
    }
  }
  return out;
}

function allSimple(st){
  const out=[];
  for(let i=0;i<64;i++){
    if(!st.cells[i]) continue;
    out.push.apply(out,simpleFor(st,i));
  }
  return out;
}

/* captures are compulsory; chains land on one square, so keep the longest per target */
function legalMoves(st){
  const caps=allCaptures(st);
  if(caps.length){
    /* Different chains can end on the same square; keep the capture taking most. */
    const best={};
    const order=[];
    for(let k=0;k<caps.length;k++){
      const mv=caps[k];
      const key=mv.from+'>'+mv.to;
      if(!best[key]){ best[key]=mv; order.push(key); }
      else if(mv.caps.length>best[key].caps.length) best[key]=mv;
    }
    return order.map(function(k){ return best[k]; });
  }
  return allSimple(st);
}

/* applyMove returns an undo closure so alpha-beta can restore captures and turn. */
function applyMove(st,mv){
  const cells=st.cells;
  const p=cells[mv.from];
  const prevTurn=st.turn, prevHalf=st.half;
  const taken=[];
  for(let k=0;k<mv.caps.length;k++){
    taken.push({i:mv.caps[k],p:cells[mv.caps[k]]});
    cells[mv.caps[k]]=null;
  }
  cells[mv.from]=null;
  const mover = mv.crown ? {k:true,c:p.c,id:p.id} : p;
  cells[mv.to]=mover;
  st.turn=other(prevTurn);
  st.half=(mv.caps.length||mv.crown)?0:prevHalf+1;

  return function undo(){
    cells[mv.to]=null;
    cells[mv.from]=p;
    for(let k=0;k<taken.length;k++) cells[taken[k].i]=taken[k].p;
    st.turn=prevTurn;
    st.half=prevHalf;
  };
}

/* Declining a compulsory capture forfeits the piece and still passes the turn. */
function removePiece(st,i){
  const p=st.cells[i];
  const prevTurn=st.turn, prevHalf=st.half;
  st.cells[i]=null;
  st.turn=other(prevTurn);
  st.half=prevHalf+1;
  return function(){
    st.cells[i]=p;
    st.turn=prevTurn;
    st.half=prevHalf;
  };
}

function moveCount(st,color){
  let n=0;
  for(let i=0;i<64;i++){ const p=st.cells[i]; if(p && p.c===color) n++; }
  return n;
}

function toText(st){
  let out='';
  for(let y=0;y<8;y++){
    for(let x=0;x<8;x++){
      const p=st.cells[y*8+x];
      out += p ? (p.c==='white' ? (p.k?'W':'w') : (p.k?'B':'b')) : '.';
    }
    out+='\n';
  }
  return out+(st.turn==='white'?'w':'b');
}

/* ---- evaluation & search (built-in fallback engine) ---- */
function evaluate(st){
  let score=0;
  for(let i=0;i<64;i++){
    const p=st.cells[i];
    if(!p) continue;
    /* Kings are much stronger; men gain a little for advancing toward promotion. */
    let v=p.k ? KING : MAN+((p.c==='white' ? 7-((i/8)|0) : ((i/8)|0))*5);
    score += p.c==='white' ? v : -v;
  }
  return st.turn==='white' ? score : -score;
}

function orderMoves(moves){
  moves.sort(function(a,b){
    if(a.caps.length!==b.caps.length) return b.caps.length-a.caps.length;
    if(a.crown!==b.crown) return a.crown?-1:1;
    return 0;
  });
  return moves;
}

function negamax(st,depth,alpha,beta,ctx,ply){
  ctx.nodes++;
  if((ctx.nodes&63)===0 && performance.now()>ctx.deadline){ ctx.stop=true; return evaluate(st); }
  /* 80 quiet plies is the app's draw rule inside search as well as at game end. */
  if(st.half>=80) return 0;
  if(depth<=0) return evaluate(st);
  const moves=legalMoves(st);
  if(!moves.length) return -MATE+ply;
  orderMoves(moves);
  let best=-Infinity;
  for(let k=0;k<moves.length;k++){
    const undo=applyMove(st,moves[k]);
    const sc=-negamax(st,depth-1,-beta,-alpha,ctx,ply+1);
    undo();
    if(ctx.stop) break;
    if(sc>best) best=sc;
    if(best>alpha) alpha=best;
    if(alpha>=beta) break;
  }
  return best;
}

/* Iterative deepening keeps the last completed depth's move if time runs out. */
function searchMove(st,budgetMs){
  const rootMoves=legalMoves(st);
  if(!rootMoves.length) return null;
  orderMoves(rootMoves);
  const ctx={nodes:0,stop:false,deadline:performance.now()+(budgetMs||800)};
  let best=rootMoves[0];
  for(let depth=1;depth<=10;depth++){
    let iterBest=null, iterScore=-Infinity, alpha=-Infinity;
    for(let k=0;k<rootMoves.length;k++){
      const undo=applyMove(st,rootMoves[k]);
      const sc=-negamax(st,depth-1,-Infinity,-alpha,ctx,1);
      undo();
      if(ctx.stop) break;
      if(sc>iterScore){ iterScore=sc; iterBest=rootMoves[k]; }
      if(sc>alpha) alpha=sc;
    }
    if(iterBest && !ctx.stop) best=iterBest;
    if(ctx.stop || performance.now()>ctx.deadline) break;
  }
  return best;
}
/* ===== RULES END ===== */

/* ------------------------------------------------------------------ *
 * Config (same conventions as the other aikit tools)
 * ------------------------------------------------------------------ */
const $=(s,r)=>(r||document).querySelector(s);
const $$=(s,r)=>Array.from((r||document).querySelectorAll(s));
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

const LS_KEY='dum-ai';
const DEFAULT_CFG={baseUrl:'',apiKey:'',model:'',temperature:0.3,undoAi:false};
const S={cfg:Object.assign({},DEFAULT_CFG)};

function saveCfg(){ try{ localStorage.setItem(LS_KEY,JSON.stringify({cfg:S.cfg})); }catch(e){} }
function loadCfg(){
  let d=null;
  try{ d=JSON.parse(localStorage.getItem(LS_KEY)||'null'); }catch(e){ d=null; }
  if(d && d.cfg) S.cfg=Object.assign({},DEFAULT_CFG,d.cfg);
}
function modelReady(){
  /* Custom endpoints may be keyless; only OpenAI's hosted API requires a key. */
  const c=S.cfg;
  if(!String(c.baseUrl||'').trim() || !String(c.model||'').trim()) return false;
  if(c.apiKey && c.apiKey.trim()) return true;
  return !/api\.openai\.com/i.test(c.baseUrl);
}
function resolveEndpoint(raw){
  let u=String(raw||'').trim().replace(/\s+/g,'');
  if(!u) return '';
  u=u.replace(/\/+$/,'');
  if(/\/chat\/completions$/i.test(u)) return u;
  if(/\/v\d+[a-z0-9]*$/i.test(u)) return u+'/chat/completions';
  return u+'/v1/chat/completions';
}
function modelsEndpoint(){ return resolveEndpoint(S.cfg.baseUrl).replace(/\/chat\/completions$/i,'')+'/models'; }
function authHeaders(cfg){
  const h={'Content-Type':'application/json'};
  if(cfg.apiKey && cfg.apiKey.trim()) h.Authorization='Bearer '+cfg.apiKey.trim();
  return h;
}
function describeFetchError(err){
  if(err && err.name==='AbortError') return t('err.timeout');
  if(err && err.status) return err.message;
  if(err instanceof TypeError) return t('err.cors');
  return (err && err.message) || t('err.generic');
}

async function chat(messages,opts){
  opts=opts||{};
  const url=resolveEndpoint(S.cfg.baseUrl);
  if(!url) throw new Error(t('err.noEndpoint'));
  const body={
    model:S.cfg.model,
    messages:messages,
    temperature: opts.temperature!=null ? opts.temperature : Number(S.cfg.temperature),
    max_tokens: opts.maxTokens || 220,
    stream:false
  };
  const ctrl=typeof AbortController!=='undefined' ? new AbortController() : null;
  const timer=ctrl ? setTimeout(function(){ ctrl.abort(); },25000) : null;
  let res;
  try{
    res=await fetch(url,{method:'POST',headers:authHeaders(S.cfg),body:JSON.stringify(body),signal:ctrl?ctrl.signal:undefined});
  }catch(err){
    if(timer) clearTimeout(timer);
    throw new Error(describeFetchError(err));
  }
  if(timer) clearTimeout(timer);
  if(!res.ok){
    let detail='';
    try{
      const txt=await res.text();
      try{
        const j=JSON.parse(txt);
        detail=(j && j.error && (j.error.message||j.error)) || j.message || '';
      }catch(e2){ detail=txt; }
    }catch(e3){}
    const err=new Error(t('err.requestFailed',{status:res.status})+(detail?': '+String(detail).slice(0,240):''));
    err.status=res.status;
    throw err;
  }
  let data;
  try{ data=await res.json(); }
  catch(e4){ throw new Error(t('err.notJson')); }
  const msg=data && data.choices && data.choices[0] && data.choices[0].message;
  let content=msg ? msg.content : '';
  if(Array.isArray(content)) content=content.map(c=>(c && (c.text||c.content)) || '').join('');
  content=String(content||'').trim();
  if(!content) throw new Error(t('err.empty'));
  return content;
}

/* ------------------------------------------------------------------ *
 * Game state
 * ------------------------------------------------------------------ */
const G={
  st:initialState(),
  player:'white',
  started:false,
  over:false,
  winner:null,
  result:'',
  selected:-1,
  last:null,
  moves:[],
  thinking:false,
  note:'',
  thought:'',
  forfeitFrom:-1
};

const pieceEls=new Map();
let aiTimer=null;

function flipped(){ return G.player==='black'; }
/* Canonical board indexes stay fixed; only Black's display is mirrored. */
function disp(i){
  const x=i%8, y=(i/8)|0;
  return flipped() ? {x:7-x,y:7-y} : {x:x,y:y};
}

/* ------------------------------------------------------------------ *
 * Board furniture
 * ------------------------------------------------------------------ */
function drawSquares(){
  const host=$('#squares');
  const parts=[];
  for(let y=0;y<8;y++){
    for(let x=0;x<8;x++){
      const light=(x+y)%2===0;
      const dx=flipped()?7-x:x, dy=flipped()?7-y:y;
      let coords='';
      if(dy===7) coords+='<span class="coord file">'+FILES[dx]+'</span>';
      if(dx===0) coords+='<span class="coord rank">'+(8-dy)+'</span>';
      parts.push('<div class="sq '+(light?'light':'dark')+'">'+coords+'</div>');
    }
  }
  host.innerHTML=parts.join('');
}

const CROWN='<svg class="crown" viewBox="0 0 20 20" aria-hidden="true"><path d="M2.6 6.2 6.5 9.8 10 3.8 13.5 9.8 17.4 6.2 15.9 15.3H4.1z"/></svg>';

function renderPieces(){
  const layer=$('#pieces');
  const seen={};
  for(let i=0;i<64;i++){
    const p=G.st.cells[i];
    if(!p) continue;
    seen[p.id]=1;
    let el=pieceEls.get(p.id);
    if(!el){
      el=document.createElement('div');
      el.className='pc '+p.c+(p.k?' king':'')+' enter';
      el.innerHTML='<span class="body"></span>'+CROWN;
      layer.appendChild(el);
      pieceEls.set(p.id,el);
      (function(node){ setTimeout(function(){ node.classList.remove('enter'); },330); })(el);
    }
    el.classList.toggle('king',!!p.k);
    const d=disp(i);
    el.style.setProperty('--x',d.x);
    el.style.setProperty('--y',d.y);
    el.classList.toggle('sel',G.selected===i);
  }
  const dead=[];
  pieceEls.forEach(function(el,id){ if(!seen[id]) dead.push([id,el]); });
  dead.forEach(function(pair){
    const el=pair[1];
    el.classList.remove('sel');
    el.classList.add('dead');
    setTimeout(function(){ if(el.parentNode) el.parentNode.removeChild(el); pieceEls.delete(pair[0]); },320);
  });
}

function renderHints(){
  const hints=[];
  const shade=[];
  if(G.started && G.last){
    for(const i of [G.last.from,G.last.to]){
      const d=disp(i);
      shade.push('<i class="mk last" style="--x:'+d.x+';--y:'+d.y+'"></i>');
    }
  }
  if(G.started && !G.over && G.selected>=0 && G.st.turn===G.player){
    const moves=legalMoves(G.st);
    for(let k=0;k<moves.length;k++){
      if(moves[k].from!==G.selected) continue;
      const d=disp(moves[k].to);
      const cap=moves[k].caps.length;
      hints.push('<i class="mk '+(cap?'cap':'dot')+'" style="--x:'+d.x+';--y:'+d.y+'">'+(cap>1?'<b>'+cap+'</b>':'')+'</i>');
    }
  }
  $('#shade').innerHTML=shade.join('');
  $('#hints').innerHTML=hints.join('');
}

function renderStatus(){
  const dot=$('#turnDot'), chip=$('#turnChip'), sub=$('#turnSub');
  const w=moveCount(G.st,'white'), b=moveCount(G.st,'black');
  const mustJump=G.started && !G.over && allCaptures(G.st).length>0;

  if(!G.started){
    chip.textContent=t('turn.ready');
    sub.textContent=t('turn.choose');
    dot.className='turnDot';
  }else if(G.over){
    chip.textContent = G.winner ? (G.winner===G.player?t('status.youWin'):t('status.aiWin')) : t('status.draw');
    sub.textContent = G.winner ? t('status.colorWins',{color:t(G.winner==='white'?'color.white':'color.black')}) : t('status.drawn');
    dot.className='turnDot done';
  }else{
    chip.textContent=(G.st.turn===G.player ? t('status.yourMove') : (G.thinking?t('status.aiThinking'):t('status.aiToMove')));
    sub.textContent=t('status.score',{white:t('color.white'),w:w,black:t('color.black'),b:b});
    dot.className='turnDot '+(G.st.turn==='white'?'white':'black')+(G.thinking?' thinking':'');
  }

  $('#jumpBadge').hidden=!(mustJump && G.st.turn===G.player && !G.thinking);
  $('#hintLine').textContent = !G.started
    ? t('hint.crown')
    : (G.over ? t('hint.newGame')
      : (G.thinking ? t('hint.validating')
        : (G.st.turn===G.player
          ? (mustJump ? t('hint.jump') : t('hint.drag'))
          : t('hint.aiChoosing'))));

  const canDecline = G.started && !G.over && !G.thinking && G.st.turn===G.player
    && G.selected>=0 && G.st.cells[G.selected] && pieceCaptures(G.st,G.selected);
  $('#declineBtn').hidden=!canDecline;

  const thought=$('#thought');
  if(G.note){
    thought.hidden=false;
    thought.innerHTML='<b>AI</b>'+esc(G.note);
  }else if(G.thought && G.started && !G.over){
    thought.hidden=false;
    thought.innerHTML='<b>AI</b>'+esc(G.thought);
  }else{
    thought.hidden=true;
    thought.textContent='';
  }

  $('#undoBtn').disabled=!G.moves.length || G.thinking;
  $('#board').className='board'+(G.started && !G.over && !G.thinking && G.st.turn===G.player ? ' act' : '');
}

function glyph(p){ return p.k?'◉':'●'; }
function pieceName(p){ return p.k?'king':'man'; }

function moveText(mv){
  const sep=mv.caps.length?'×':'–';
  return sq(mv.from)+sep+mv.path.map(sq).join(sep)+(mv.crown?'=K':'');
}

function renderLog(){
  const list=$('#moveList');
  if(!G.moves.length){
    list.innerHTML='<li class="mvEmpty">'+esc(t('moves.empty'))+'</li>';
  }else{
    const rows=[];
    for(let k=0;k<G.moves.length;k+=2){
      const a=G.moves[k], b=G.moves[k+1];
      rows.push('<li class="mv"><span class="mvNo">'+(k/2+1)+'.</span>'
        +'<span class="mvGlyph white">'+glyph(a.piece)+'</span>'
        +'<span class="mvTxt">'+esc(a.text)+(a.note?' <span class="mvNote">'+esc(a.note)+'</span>':'')+'</span>'
        +(b ? '<span class="mvGlyph black">'+glyph(b.piece)+'</span><span class="mvTxt">'+esc(b.text)+(b.note?' <span class="mvNote">'+esc(b.note)+'</span>':'')+'</span>' : '<span class="mvTxt"></span>')
        +'</li>');
    }
    list.innerHTML=rows.join('');
    list.scrollTop=list.scrollHeight;
  }
  $('#moveCount').textContent=G.moves.length;
}

function renderAll(){
  renderPieces();
  renderHints();
  renderStatus();
  renderLog();
}

/* ------------------------------------------------------------------ *
 * Moves
 * ------------------------------------------------------------------ */
function pointFromEvent(ev){
  const r=$('#board').getBoundingClientRect();
  let x=Math.floor((ev.clientX-r.left)/r.width*8);
  let y=Math.floor((ev.clientY-r.top)/r.height*8);
  x=Math.max(0,Math.min(7,x));
  y=Math.max(0,Math.min(7,y));
  if(flipped()){ x=7-x; y=7-y; }
  return y*8+x;
}

function rejectBounce(from,to){
  const p=G.st.cells[from];
  if(!p) return;
  const el=pieceEls.get(p.id);
  if(!el) return;
  const a=disp(from), b=disp(to);
  el.style.setProperty('--x',b.x);
  el.style.setProperty('--y',b.y);
  setTimeout(function(){
    el.style.setProperty('--x',a.x);
    el.style.setProperty('--y',a.y);
    el.classList.add('shake');
    setTimeout(function(){ el.classList.remove('shake'); },360);
  },140);
}

function illegalReason(from,to){
  const st=G.st;
  const p=st.cells[from];
  if(!p) return t('illegal.none');
  if(p.c!==st.turn) return t('illegal.notYours');
  const q=st.cells[to];
  if(q && q.c===p.c) return t('illegal.ownPiece');
  if(!p.k){
    const dy=(to>>3)-(from>>3);
    if(dy===fwd(p.c)*-1) return t('illegal.backwards');
    if(dy!==fwd(p.c)) return t('illegal.manStep');
  }
  if(allCaptures(st).length) return t('illegal.compulsory');
  if(p.k) return t('illegal.kingFly');
  return t('illegal.reach');
}

function attemptMove(from,to){
  if(from===to) return;
  const target=G.st.cells[to];
  if(target && target.c===G.st.turn){ G.selected=to; renderPieces(); renderHints(); renderStatus(); return; }
  const options=legalMoves(G.st).filter(function(m){ return m.from===from && m.to===to; });
  if(!options.length){
    const reason=illegalReason(from,to);
    rejectBounce(from,to);
    toast(t('illegal.toast',{reason:reason}));
    G.selected=-1;
    renderPieces(); renderHints(); renderStatus();
    return;
  }
  /* Same endpoints can hide different capture chains; the first legal chain wins. */
  commitMove(options[0]);
}

function commitMove(mv,note){
  const st=G.st;
  const piece=st.cells[mv.from];
  const text=moveText(mv);
  const undo=applyMove(st,mv);
  G.moves.push({
    text:text,
    note:note||'',
    piece:{k:!!(piece.k||mv.crown),c:piece.c},
    undo:undo,
    from:mv.from,
    to:mv.to
  });
  G.last={from:mv.from,to:mv.to};
  G.selected=-1;
  G.note='';
  renderAll();
  finishTurn();
}

function finishTurn(){
  /* st.turn is already the side to move; other() is the side that just moved and wins these checks. */
  const mover=other(G.st.turn);
  if(moveCount(G.st,G.st.turn)===0){ endGame('pieces',mover); return; }
  if(!legalMoves(G.st).length){ endGame('blocked',mover); return; }
  if(G.st.half>=80){ endGame('draw',null); return; }
  renderStatus();
  maybeAI();
}

function endGame(result,winner){
  G.over=true;
  G.thinking=false;
  G.result=result;
  G.selected=-1;
  G.winner=winner;
  renderAll();

  const winnerName=t(winner==='white'?'color.white':'color.black');
  const loser=t(winner==='white'?'color.black':'color.white');
  const moveNo=Math.ceil(G.moves.length/2);
  let kicker=t('end.kicker.over'), headline=t('end.head.draw'), body='';

  if(result==='pieces'){
    kicker=t('end.kicker.pieces');
    headline=(winner===G.player?t('end.head.you'):t('end.head.ai'));
    body=t(moveNo===1?'end.body.piecesOne':'end.body.piecesMany',{loser:loser,n:moveNo});
  }else if(result==='blocked'){
    kicker=t('end.kicker.blocked');
    headline=(winner===G.player?t('end.head.you'):t('end.head.ai'));
    body=t('end.body.blocked',{loser:loser,winner:winnerName,n:moveNo});
  }else{
    kicker=t('end.kicker.drawn');
    headline=t('end.head.draw');
    body=t('end.body.draw');
  }

  $('#endKicker').textContent=kicker;
  $('#endHeadline').textContent=headline;
  $('#endBody').textContent=body;
  $('#endDialog').hidden=false;
  $('#endClose').focus();
}

/* ------------------------------------------------------------------ *
 * Pointer input: drag or tap
 * ------------------------------------------------------------------ */
let dragState=null;

function boardPointerDown(ev){
  if(!G.started || G.over || !$('#forfeitDialog').hidden) return;
  if(ev.button!=null && ev.button>0) return;
  if(G.thinking || G.st.turn!==G.player){
    toast(t('toast.waitAI'));
    return;
  }
  const i=pointFromEvent(ev);
  const p=G.st.cells[i];
  dragState={from:-1,id:null,x:ev.clientX,y:ev.clientY,moved:false,wasSelected:false};
  if(p && p.c===G.st.turn){
    dragState.from=i;
    dragState.id=p.id;
    dragState.wasSelected=(G.selected===i);
    if(!dragState.wasSelected){ G.selected=i; renderPieces(); renderHints(); renderStatus(); }
    const board=$('#board');
    if(board.setPointerCapture){ try{ board.setPointerCapture(ev.pointerId); }catch(e){} }
    if(ev.cancelable) ev.preventDefault();
  }else if(G.selected<0 && p){
    toast(t('toast.aiPiece'));
  }
}

function boardPointerMove(ev){
  const d=dragState;
  if(!d || d.from<0) return;
  const dx=ev.clientX-d.x, dy=ev.clientY-d.y;
  if(!d.moved && Math.abs(dx)+Math.abs(dy)<6) return;
  d.moved=true;
  const el=pieceEls.get(d.id);
  if(!el) return;
  const r=$('#board').getBoundingClientRect();
  const home=disp(d.from);
  const cx=r.left+(home.x+0.5)*r.width/8;
  const cy=r.top+(home.y+0.5)*r.height/8;
  el.classList.add('dragging');
  /* Inline transform overrides the piece transition so it tracks the pointer 1:1. */
  el.style.transform='translate(-50%,-50%) translate('+(ev.clientX-cx)+'px,'+(ev.clientY-cy)+'px) scale(1.09)';
  if(ev.cancelable) ev.preventDefault();
}

function boardPointerUp(ev){
  const d=dragState;
  dragState=null;
  if(!d) return;
  const el=d.id ? pieceEls.get(d.id) : null;
  if(el){ el.classList.remove('dragging'); el.style.transform=''; }
  if(!G.started || G.over || G.thinking || G.st.turn!==G.player) return;
  if(!$('#forfeitDialog').hidden) return;
  const to=pointFromEvent(ev);
  if(d.from>=0){
    if(d.moved){
      if(to!==d.from) attemptMove(d.from,to);
      return;
    }
    if(d.wasSelected){ G.selected=-1; renderPieces(); renderHints(); renderStatus(); }
    return;
  }
  if(G.selected>=0){ attemptMove(G.selected,to); return; }
}

function boardPointerCancel(){
  const d=dragState;
  dragState=null;
  if(!d || !d.id) return;
  const el=pieceEls.get(d.id);
  if(el){ el.classList.remove('dragging'); el.style.transform=''; }
  G.selected=-1;
  renderPieces(); renderHints(); renderStatus();
}

/* ------------------------------------------------------------------ *
 * Declining a compulsory capture (forfeit)
 * ------------------------------------------------------------------ */
function openForfeit(){
  const i=G.selected;
  const p=i>=0 ? G.st.cells[i] : null;
  if(!p || p.c!==G.st.turn) return;
  if(!pieceCaptures(G.st,i)){ toast(t('forfeit.none')); return; }
  G.forfeitFrom=i;
  $('#forfeitBody').textContent=t('forfeit.body',{piece:t('piece.'+pieceName(p)),sq:sq(i)});
  $('#forfeitDialog').hidden=false;
  $('#forfeitOk').focus();
}
function closeForfeit(){
  $('#forfeitDialog').hidden=true;
  G.forfeitFrom=-1;
}
function confirmForfeit(){
  const i=G.forfeitFrom;
  closeForfeit();
  const p=i>=0 ? G.st.cells[i] : null;
  if(!p || G.over || G.thinking) return;
  const undo=removePiece(G.st,i);
  G.moves.push({text:sq(i),note:t('mv.forfeit'),piece:{k:!!p.k,c:p.c},undo:undo,from:i,to:i});
  G.selected=-1;
  G.last=null;
  G.note='';
  renderAll();
  toast(t('toast.forfeit'));
  finishTurn();
}

/* ------------------------------------------------------------------ *
 * AI
 * ------------------------------------------------------------------ */
function maybeAI(){
  if(!G.started || G.over || G.thinking) return;
  if(G.st.turn===G.player) return;
  clearTimeout(aiTimer);
  aiTimer=setTimeout(function(){ aiMove(); },420);
}

async function aiMove(){
  if(!G.started || G.over || G.thinking || G.st.turn===G.player) return;
  let legal=legalMoves(G.st);
  if(!legal.length){ endGame('blocked',other(G.st.turn)); return; }

  G.thinking=true;
  G.note='';
  renderStatus();

  const started=performance.now();
  let mv=null, note='';

  if(modelReady()){
    try{
      const reply=await requestModelMove(legal);
      if(reply){ mv=reply.mv; note=reply.thought||''; }
      else{
        G.note=t('note.noLegal');
        toast(t('toast.modelIllegal'));
      }
    }catch(err){
      G.note=t('note.endpoint',{err:describeFetchError(err)});
      toast(t('toast.endpointFail',{err:describeFetchError(err)}));
    }
  }

  if(!mv){
    G.note=G.note||t('note.engineChoosing');
    renderStatus();
    await sleep(50);
    mv=searchMove(G.st,800);
  }

  /* Pad fast engine replies so the opponent still feels deliberate. */
  const wait=Math.max(0,560-(performance.now()-started));
  if(wait>0) await sleep(wait);

  legal=legalMoves(G.st);
  let chosen=null;
  for(let k=0;k<legal.length;k++){
    if(mv && legal[k].from===mv.from && legal[k].to===mv.to){ chosen=legal[k]; break; }
  }
  G.thinking=false;
  if(!chosen){
    G.note=t('note.rejected');
    renderStatus();
    chosen=searchMove(G.st,500) || legal[0];
    if(!chosen){ endGame('blocked',other(G.st.turn)); return; }
  }
  G.thought=note||G.thought;
  G.note='';
  commitMove(chosen);
}

/* ------------------------------------------------------------------ *
 * Asking the model
 * ------------------------------------------------------------------ */
const AI_SYSTEM=[
  'You are a strong dum (dam) player — the draughts of Singapore and Malaysia.',
  'Rules: a man steps one square diagonally forward and captures forward only; a king slides any distance along a diagonal and captures an enemy piece from a distance, landing on any empty square beyond it; captures are compulsory, and a piece that declines a capture is forfeited; a man reaching the far row becomes a king; chains continue while the same piece can still jump; a side with no pieces or no legal move loses.',
  'You will be given the position, the recent moves and the complete list of legal moves in coordinate notation (b3-c4 for a step, b3xd5xf7 for a jump chain). Choose one move from that list and copy it verbatim.',
  'Reply with one JSON object and nothing else: {"move":"<move>","thought":"<12 words at most>"}'
].join('\n');

function boardText(st){
  const rows=['   +-----------------+'];
  for(let y=0;y<8;y++){
    let line=(8-y)+' | ';
    for(let x=0;x<8;x++){
      const p=st.cells[y*8+x];
      line += (p ? (p.c==='white' ? (p.k?'W':'w') : (p.k?'B':'b')) : ((x+y)%2?'·':' '))+' ';
    }
    rows.push(line+'|');
  }
  rows.push('   +-----------------+');
  rows.push('     a b c d e f g h');
  return rows.join('\n');
}

function aiPrompt(legal){
  const mine=G.st.turn==='white'?'White':'Black';
  const list=legal.map(function(m){ return moveText(m); }).join(' ');
  const recent=G.moves.slice(-8).map(function(m){ return m.text; }).join(' ');
  return [
    'You are playing '+mine+' and it is your turn. Move number '+(Math.floor(G.moves.length/2)+1)+'.',
    '',
    'POSITION — w/W are White men/kings, b/B are Black men/kings, · marks a playable square; rank 8 at the top.',
    boardText(G.st),
    '',
    'PIECES: White '+moveCount(G.st,'white')+' · Black '+moveCount(G.st,'black')+'.',
    'RECENT MOVES: '+(recent||'(none)'),
    '',
    'LEGAL MOVES (copy exactly one of these):',
    list,
    '',
    'Captures are compulsory: if any move contains an x, it must be a capture move. Take material, crown men, and keep your back row sound.',
    'Reply with JSON only: {"move":"<move>","thought":"<12 words>"}'
  ].join('\n');
}

function parseMoveReply(raw){
  const s=String(raw||'').replace(/```(?:json)?/gi,'');
  let obj=null;
  const start=s.indexOf('{');
  if(start>=0){
    let depth=0, end=-1;
    for(let i=start;i<s.length;i++){
      if(s[i]==='{') depth++;
      else if(s[i]==='}'){ depth--; if(!depth){ end=i; break; } }
    }
    if(end>start){ try{ obj=JSON.parse(s.slice(start,end+1)); }catch(e){ obj=null; } }
  }
  let move=obj && (obj.move||obj.bestmove||obj.best_move);
  const thought=obj && (obj.thought||obj.reason||obj.why||'');
  if(!move){
    const m=s.match(/([a-h])\s*([1-8])\s*(?:-|–|—|>|to|→|x|×)?\s*([a-h])\s*([1-8])/i);
    if(m) move=m[0];
  }
  return {move:String(move||''),thought:String(thought||'').slice(0,180)};
}

function matchLegal(str,legal){
  const s=String(str||'').toLowerCase().replace(/\s+/g,'');
  /* Jump chains list every landing; only the endpoints identify the move. */
  const pairs=s.match(/[a-h][1-8]/g);
  if(!pairs || pairs.length<2) return null;
  const from=sqIndex(pairs[0]);
  const to=sqIndex(pairs[pairs.length-1]);
  const hit=legal.filter(function(m){ return m.from===from && m.to===to; });
  return hit.length ? hit[0] : null;
}

async function requestModelMove(legal){
  const msgs=[
    {role:'system',content:AI_SYSTEM+AI_LANG_NOTE},
    {role:'user',content:aiPrompt(legal)}
  ];
  const example=moveText(legal[0]);
  for(let attempt=1;attempt<=3;attempt++){
    const raw=await chat(msgs,{temperature:Number(S.cfg.temperature),maxTokens:200});
    const parsed=parseMoveReply(raw);
    const mv=matchLegal(parsed.move,legal);
    if(mv) return {mv:mv,thought:parsed.thought};

    G.note=t('note.attempt',{n:attempt,move:String(parsed.move||'no move').slice(0,18)});
    renderStatus();
    msgs.push({role:'assistant',content:String(raw).slice(0,400)});
    msgs.push({role:'user',content:'That move is illegal in this position and has been reversed. You must reply with one move copied verbatim from the LEGAL MOVES list (for example "'+example+'"). Reply with JSON only.'});
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * New game / undo
 * ------------------------------------------------------------------ */
function clearPieces(){
  pieceEls.forEach(function(el){ if(el.parentNode) el.parentNode.removeChild(el); });
  pieceEls.clear();
}

function resetBoardState(){
  clearTimeout(aiTimer);
  G.st=initialState();
  G.over=false;
  G.winner=null;
  G.result='';
  G.selected=-1;
  G.last=null;
  G.moves=[];
  G.thinking=false;
  G.note='';
  G.thought='';
  G.forfeitFrom=-1;
  $('#endDialog').hidden=true;
  $('#forfeitDialog').hidden=true;
}

function resetToStart(){
  resetBoardState();
  G.started=false;
  G.player='white';
  clearPieces();
  drawSquares();
  $('#startOverlay').hidden=false;
  renderAll();
}

function startGame(playerSide){
  resetBoardState();
  G.player=playerSide;
  G.started=true;
  clearPieces();
  drawSquares();
  $('#startOverlay').hidden=true;
  renderAll();
  if(G.st.turn!==G.player) maybeAI();
}

function undo(){
  if(!G.started || G.thinking || !G.moves.length) return;
  clearTimeout(aiTimer);
  let count=0;
  if(S.cfg.undoAi){
    G.moves.pop().undo();
    count=1;
  }else{
    do{
      G.moves.pop().undo();
      count++;
    } while(G.moves.length && G.st.turn!==G.player);
  }
  const last=G.moves[G.moves.length-1];
  G.last=last ? {from:last.from,to:last.to} : null;
  G.over=false;
  G.winner=null;
  G.result='';
  G.selected=-1;
  G.note='';
  G.thought='';
  G.forfeitFrom=-1;
  $('#endDialog').hidden=true;
  $('#forfeitDialog').hidden=true;
  renderAll();
  toast(count>1 ? t('toast.roundBack') : (G.st.turn===G.player ? t('toast.moveBack') : t('toast.aiBack')));
  if(G.st.turn!==G.player) maybeAI();
}

/* ------------------------------------------------------------------ *
 * Toast & settings
 * ------------------------------------------------------------------ */
let toastTimer=null;
function toast(msg,ms){
  const el=$('#toast');
  el.textContent=msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(function(){ el.classList.remove('show'); },ms||2800);
}

function syncAiLabels(){
  const ready=modelReady();
  const name=ready ? String(S.cfg.model||'AI') : t('status.local');
  $('#statusText').textContent=name;
  $('#statusPill').classList.toggle('on',ready);
  $('#statusPill').hidden=!ready;
  $('#settingsBtn').hidden=!ready;
  $('#connectBtn').hidden=ready;
  $('#aiBadge').textContent=ready?t('ai.badgeModel'):t('ai.badgeLocal');
  $('#aiLine').textContent=ready
    ? t('ai.lineModel',{name:name})
    : t('ai.lineLocal');
}

function openSettings(){
  $('#cfgUrl').value=S.cfg.baseUrl||'';
  $('#cfgKey').value=S.cfg.apiKey||'';
  $('#cfgModel').value=S.cfg.model||'';
  $('#cfgTemp').value=String(S.cfg.temperature);
  $('#cfgTempVal').textContent=Number(S.cfg.temperature).toFixed(2);
  $('#cfgResolved').textContent=resolveEndpoint(S.cfg.baseUrl)||'—';
  $('#cfgUndoAi').checked=!!S.cfg.undoAi;
  $('#testResult').textContent='';
  $('#testResult').className='testResult';
  $('#modelChips').hidden=true;
  $('#modelChips').innerHTML='';
  $('#cfgKey').type='password';
  $('#toggleKey').textContent=t('settings.show');
  $('#settingsSheet').hidden=false;
}
function closeSettings(){ $('#settingsSheet').hidden=true; }

function saveSettings(){
  S.cfg={
    baseUrl:$('#cfgUrl').value.trim()||DEFAULT_CFG.baseUrl,
    apiKey:$('#cfgKey').value,
    model:$('#cfgModel').value.trim()||DEFAULT_CFG.model,
    temperature:Number($('#cfgTemp').value),
    undoAi:$('#cfgUndoAi').checked
  };
  saveCfg();
  syncAiLabels();
  closeSettings();
  toast(modelReady() ? t('toast.savedModel',{model:S.cfg.model}) : t('toast.savedLocal'));
}

async function testConnection(){
  const btn=$('#testConn'), out=$('#testResult');
  const cfg={baseUrl:$('#cfgUrl').value.trim(),apiKey:$('#cfgKey').value,model:$('#cfgModel').value.trim(),temperature:0.2};
  if(!cfg.baseUrl || !cfg.model){
    out.textContent=t('test.needFields');
    out.className='testResult bad';
    return;
  }
  const prev=Object.assign({},S.cfg);
  S.cfg=cfg;
  btn.disabled=true;
  out.textContent=t('test.testing');
  out.className='testResult';
  try{
    await chat([{role:'user',content:'Reply with the single word: ready'}],{maxTokens:12,temperature:0});
    out.textContent=t('test.ok');
    out.className='testResult ok';
  }catch(err){
    out.textContent=describeFetchError(err);
    out.className='testResult bad';
  }finally{
    S.cfg=prev;
    btn.disabled=false;
  }
}

async function fetchModels(){
  const btn=$('#fetchModels'), box=$('#modelChips');
  btn.disabled=true;
  try{
    const res=await fetch(modelsEndpoint(),{headers:authHeaders(S.cfg)});
    if(!res.ok) throw new Error(t('err.requestFailed',{status:res.status}));
    const data=await res.json();
    const ids=(data && data.data ? data.data : []).map(function(m){ return m && m.id; }).filter(Boolean).slice(0,60);
    if(!ids.length){ toast(t('toast.modelsEmpty')); return; }
    box.innerHTML=ids.map(function(id){ return '<button type="button" data-model="'+esc(id)+'">'+esc(id)+'</button>'; }).join('');
    box.hidden=false;
    $$('#modelChips button').forEach(function(b){ b.onclick=function(){ $('#cfgModel').value=b.dataset.model; }; });
  }catch(err){
    toast(describeFetchError(err));
  }finally{
    btn.disabled=false;
  }
}

/* ------------------------------------------------------------------ *
 * Wiring & boot
 * ------------------------------------------------------------------ */
function wire(){
  $('#settingsBtn').onclick=openSettings;
  $('#connectBtn').onclick=openSettings;
  $('#statusPill').onclick=openSettings;
  $('#aiSettingsBtn').onclick=openSettings;
  $('#newBtn').onclick=resetToStart;
  $('#undoBtn').onclick=undo;
  const board=$('#board');
  board.addEventListener('pointerdown',boardPointerDown);
  board.addEventListener('pointermove',boardPointerMove);
  board.addEventListener('pointerup',boardPointerUp);
  board.addEventListener('pointercancel',boardPointerCancel);
  $$('[data-close-settings]').forEach(function(b){ b.onclick=closeSettings; });
  $('#settingsForm').addEventListener('submit',function(ev){ ev.preventDefault(); saveSettings(); });
  $('#toggleKey').onclick=function(){
    const k=$('#cfgKey');
    k.type = k.type==='password' ? 'text' : 'password';
    $('#toggleKey').textContent = k.type==='password' ? t('settings.show') : t('settings.hide');
  };
  $('#cfgTemp').oninput=function(){ $('#cfgTempVal').textContent=Number($('#cfgTemp').value).toFixed(2); };
  $('#cfgUrl').oninput=function(){ $('#cfgResolved').textContent=resolveEndpoint($('#cfgUrl').value)||'—'; };
  $('#testConn').onclick=testConnection;
  $('#fetchModels').onclick=fetchModels;
  $$('.startBtns [data-first]').forEach(function(b){
    b.onclick=function(){ startGame(b.dataset.first==='ai' ? 'black' : 'white'); };
  });
  $('#declineBtn').onclick=openForfeit;
  $('#forfeitOk').onclick=confirmForfeit;
  $('#forfeitCancel').onclick=closeForfeit;
  $$('[data-close-forfeit]').forEach(function(b){ b.onclick=closeForfeit; });
  $('#endClose').onclick=function(){ $('#endDialog').hidden=true; };
  $('#endNew').onclick=function(){ $('#endDialog').hidden=true; resetToStart(); };
  $$('[data-close-end]').forEach(function(b){ b.onclick=function(){ $('#endDialog').hidden=true; }; });
  document.addEventListener('keydown',function(ev){
    if(ev.key!=='Escape') return;
    if(!$('#forfeitDialog').hidden){ closeForfeit(); return; }
    if(!$('#settingsSheet').hidden){ closeSettings(); return; }
    if(!$('#endDialog').hidden){ $('#endDialog').hidden=true; }
  });
}

loadCfg();
drawSquares();
syncAiLabels();
wire();
resetToStart();



  /* ---------- Language selector ---------- */
  // Custom dropdown: the button face swaps to a short code on small screens
  // via CSS, while the menu always lists full names. Each language is a
  // separate HTML file, so picking one navigates to it.
  const langSelect = document.getElementById('langSelect');
  if (langSelect) {
    const langBtn = langSelect.querySelector('.lang-btn');
    const langMenu = langSelect.querySelector('.lang-menu');
    const langItems = [...langMenu.querySelectorAll('li')];
    const langFull = langBtn.querySelector('.lang-full');
    const langCode = langBtn.querySelector('.lang-code');
    const curFile = location.pathname.split('/').pop() || 'index.html';
    const markLang = () => {
      langItems.forEach(li => {
        const on = li.dataset.value === curFile;
        li.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on) { langFull.textContent = li.dataset.full; langCode.textContent = li.dataset.code; }
      });
    };
    const closeLang = () => { langMenu.hidden = true; langBtn.setAttribute('aria-expanded', 'false'); };
    markLang();
    langBtn.addEventListener('click', e => {
      e.stopPropagation();
      const open = langMenu.hidden;
      langMenu.hidden = !open;
      langBtn.setAttribute('aria-expanded', String(open));
    });
    langItems.forEach(li => li.addEventListener('click', () => { location.href = li.dataset.value; }));
    document.addEventListener('click', e => { if (!langSelect.contains(e.target)) closeLang(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLang(); });
  }

  /* ---------- Share ---------- */
  async function sharePage(){
    const data = { title: document.title, url: location.href };
    try {
      if (navigator.share) { await navigator.share(data); }
      else {
        await navigator.clipboard.writeText(location.href);
        toast(t('nav.copied'));
      }
    } catch (e) {}
  }
  const shareBtn = document.getElementById('shareBtn');
  if (shareBtn) shareBtn.addEventListener('click', sharePage);
  const footShare = document.getElementById('footShare');
  if (footShare) footShare.addEventListener('click', sharePage);

  /* ---------- Contact dialog ---------- */
  const contactSheet = document.getElementById('contactSheet');
  const contactForm = document.getElementById('contactForm');
  const contactStatus = document.getElementById('contactStatus');
  const cfSend = document.getElementById('cfSend');
  function closeContact(){ if (contactSheet) contactSheet.hidden = true; }
  $$('[data-contact-open]').forEach(function(btn){
    btn.addEventListener('click', function(){
      if (!contactSheet) return;
      contactStatus.hidden = true; contactStatus.textContent = '';
      contactStatus.className = 'cStatus';
      contactSheet.hidden = false;
      const n = document.getElementById('cfName'); if (n) n.focus();
    });
  });
  $$('[data-close-contact]').forEach(function(el){ el.addEventListener('click', closeContact); });
  document.addEventListener('keydown', function(ev){
    if (ev.key === 'Escape' && contactSheet && !contactSheet.hidden) closeContact();
  });
  if (contactForm) contactForm.addEventListener('submit', async function(ev){
    ev.preventDefault();
    if (cfSend.disabled) return;
    function status(msg, ok){
      contactStatus.hidden = false;
      contactStatus.textContent = msg;
      contactStatus.className = 'cStatus ' + (ok ? 'ok' : 'err');
    }
    const name = document.getElementById('cfName').value.trim();
    const email = document.getElementById('cfEmail').value.trim();
    const message = document.getElementById('cfMessage').value.trim();
    if (!name) { status(t('contact.errName'), false); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { status(t('contact.errEmail'), false); return; }
    if (message.length < 10) { status(t('contact.errMessage'), false); return; }
    cfSend.disabled = true;
    const sendLabel = cfSend.querySelector('span');
    const oldLabel = sendLabel ? sendLabel.textContent : '';
    if (sendLabel) sendLabel.textContent = t('contact.sending');
    try {
      const body = new URLSearchParams({
        name: name, email: email, message: message,
        website: contactForm.querySelector('[name="website"]').value || ''
      });
      const res = await fetch('https://jctansg.alwaysdata.net/contact/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: body
      });
      const data = await res.json().catch(function(){ return {}; });
      if (res.ok && data.ok) {
        contactForm.reset();
        status(t('contact.success'), true);
        setTimeout(closeContact, 2200);
      } else {
        status(t('contact.error'), false);
      }
    } catch (e) {
      status(t('contact.error'), false);
    } finally {
      cfSend.disabled = false;
      if (sendLabel) sendLabel.textContent = oldLabel;
    }
  });
})();
