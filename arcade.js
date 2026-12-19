(() => {
  const games = [
    { id: "snake", name: "Snake", genre: "Classic arcade", icon: "🐍", tone: "snake", description: "Eat, grow and avoid your tail." },
    { id: "2048", name: "2048", genre: "Puzzle", icon: "🔢", tone: "tiles", description: "Merge matching tiles to reach 2048." },
    { id: "memory", name: "Memory Match", genre: "Brain game", icon: "🧠", tone: "memory", description: "Flip cards and find every pair." },
    { id: "breakout", name: "Brick Breaker", genre: "Arcade", icon: "🧱", tone: "breakout", description: "Bounce the ball and clear the bricks." }
  ];
  let overlay = null, cleanup = () => {}, activeGame = null;
  const esc = value => String(value).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  function ensureOverlay() {
    if (overlay?.isConnected) return overlay;
    overlay = document.createElement("div");
    overlay.className = "gomogie-arcade-overlay";
    overlay.hidden = true;
    overlay.innerHTML = '<section class="gomogie-arcade-dialog" role="dialog" aria-modal="true" aria-label="GomoGie Arcade"><header class="gomogie-arcade-top"><button type="button" class="gomogie-arcade-back" data-arcade-back hidden>‹ <span>All games</span></button><div class="gomogie-arcade-brand"><span>▣</span><div><strong>GomoGie Arcade</strong><small>Quick games. Good breaks.</small></div></div><button type="button" class="gomogie-arcade-close" aria-label="Close arcade">×</button></header><div class="gomogie-arcade-content"></div></section>';
    document.body.appendChild(overlay);
    overlay.addEventListener("click", event => {
      if (event.target === overlay || event.target.closest(".gomogie-arcade-close")) close();
      if (event.target.closest("[data-arcade-back]")) showLibrary();
      const card = event.target.closest("[data-arcade-launch]");
      if (card) launch(card.dataset.arcadeLaunch);
      const control = event.target.closest("[data-arcade-control]");
      if (control) window.dispatchEvent(new CustomEvent("gomogie-arcade-control", { detail: control.dataset.arcadeControl }));
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && overlay && !overlay.hidden) close();
    });
    return overlay;
  }
  function close() {
    cleanup(); cleanup = () => {}; activeGame = null;
    if (overlay) overlay.hidden = true;
  }
  function showLibrary() {
    cleanup(); cleanup = () => {}; activeGame = null;
    const root = ensureOverlay(), content = root.querySelector(".gomogie-arcade-content");
    root.querySelector("[data-arcade-back]").hidden = true;
    content.innerHTML = '<div class="gomogie-arcade-intro"><span class="gomogie-arcade-kicker">TAKE A QUICK BREAK</span><h2>Choose your game</h2><p>Pick a game and start playing instantly.</p></div><div class="gomogie-arcade-library">' + games.map(game => '<button class="gomogie-arcade-game-card '+game.tone+'" type="button" data-arcade-launch="'+game.id+'"><span class="gomogie-arcade-game-art">'+game.icon+'</span><span class="gomogie-arcade-game-copy"><strong>'+game.name+'</strong><small>'+game.genre+'</small><em>Play now ↗</em></span></button>').join("") + '</div><p class="gomogie-arcade-footnote">Made for quick play on desktop and mobile.</p>';
    root.hidden = false;
  }
  function launch(id) {
    const game = games.find(item => item.id === id);
    if (!game) return;
    cleanup(); cleanup = () => {}; activeGame = id;
    const root = ensureOverlay(), content = root.querySelector(".gomogie-arcade-content");
    root.querySelector("[data-arcade-back]").hidden = false;
    content.innerHTML = '<div class="gomogie-arcade-game-head"><div><span class="gomogie-arcade-kicker">'+esc(game.genre.toUpperCase())+'</span><h2>'+esc(game.name)+'</h2></div><button type="button" class="gomogie-arcade-restart" data-arcade-control="restart">↻ Restart</button></div><div class="gomogie-arcade-stage" data-arcade-stage></div><div class="gomogie-arcade-help" data-arcade-help></div>';
    root.hidden = false;
    const stage = content.querySelector("[data-arcade-stage]"), help = content.querySelector("[data-arcade-help]");
    if (id === "snake") runSnake(stage, help);
    if (id === "2048") run2048(stage, help);
    if (id === "memory") runMemory(stage, help);
    if (id === "breakout") runBreakout(stage, help);
  }
  function bindRestart(fn) {
    const listener = event => { if (event.detail === "restart") fn(); };
    window.addEventListener("gomogie-arcade-control", listener);
    return () => window.removeEventListener("gomogie-arcade-control", listener);
  }
  function runSnake(stage, help) {
    let timer, keyHandler, direction, nextDirection, snake, food, score, over;
    const size = 18, canvas = document.createElement("canvas");
    canvas.width = 360; canvas.height = 360; canvas.className = "gomogie-arcade-canvas";
    stage.innerHTML = '<div class="gomogie-arcade-score">Score <strong data-score>0</strong></div>';
    stage.appendChild(canvas);
    const ctx = canvas.getContext("2d");
    function reset() {
      clearInterval(timer); direction = "right"; nextDirection = "right"; snake = [{x:8,y:9},{x:7,y:9},{x:6,y:9}]; score = 0; over = false;
      food = {x:13,y:9}; stage.querySelector("[data-score]").textContent = "0"; draw();
      timer = setInterval(tick, 125);
    }
    function draw() {
      ctx.fillStyle = "#091a23"; ctx.fillRect(0,0,360,360);
      ctx.strokeStyle = "rgba(255,255,255,.045)";
      for(let i=0;i<=18;i++){ctx.beginPath();ctx.moveTo(i*20,0);ctx.lineTo(i*20,360);ctx.stroke();ctx.beginPath();ctx.moveTo(0,i*20);ctx.lineTo(360,i*20);ctx.stroke();}
      ctx.fillStyle = "#ffb454";ctx.beginPath();ctx.arc(food.x*20+10,food.y*20+10,7,0,Math.PI*2);ctx.fill();
      snake.forEach((p,i)=>{ctx.fillStyle=i?"#16a995":"#7af2d7";ctx.beginPath();ctx.roundRect(p.x*20+1,p.y*20+1,18,18,5);ctx.fill();});
      if(over){ctx.fillStyle="rgba(0,0,0,.62)";ctx.fillRect(0,0,360,360);ctx.fillStyle="#fff";ctx.textAlign="center";ctx.font="bold 25px system-ui";ctx.fillText("Game over",180,170);ctx.font="14px system-ui";ctx.fillText("Tap Restart to play again",180,198);}
    }
    function tick() {
      direction=nextDirection; const head={...snake[0]};
      if(direction==="up")head.y--;if(direction==="down")head.y++;if(direction==="left")head.x--;if(direction==="right")head.x++;
      if(head.x<0||head.x>=18||head.y<0||head.y>=18||snake.some(p=>p.x===head.x&&p.y===head.y)){over=true;clearInterval(timer);draw();return;}
      snake.unshift(head);
      if(head.x===food.x&&head.y===food.y){score+=10;stage.querySelector("[data-score]").textContent=score;do{food={x:Math.floor(Math.random()*18),y:Math.floor(Math.random()*18)}}while(snake.some(p=>p.x===food.x&&p.y===food.y));}
      else snake.pop();
      draw();
    }
    keyHandler=e=>{const map={ArrowUp:"up",w:"up",ArrowDown:"down",s:"down",ArrowLeft:"left",a:"left",ArrowRight:"right",d:"right"};const d=map[e.key];if(!d)return;e.preventDefault();if((d==="up"&&direction!=="down")||(d==="down"&&direction!=="up")||(d==="left"&&direction!=="right")||(d==="right"&&direction!=="left"))nextDirection=d;};
    window.addEventListener("keydown",keyHandler);
    help.innerHTML='Use arrow keys or swipe the board. <div class="gomogie-arcade-dpad"><button data-dir="up">↑</button><div><button data-dir="left">←</button><button data-dir="down">↓</button><button data-dir="right">→</button></div></div>';
    const dpad=e=>{const b=e.target.closest("[data-dir]");if(b){const d=b.dataset.dir;if((d==="up"&&direction!=="down")||(d==="down"&&direction!=="up")||(d==="left"&&direction!=="right")||(d==="right"&&direction!=="left"))nextDirection=d;}};
    help.addEventListener("click",dpad);
    let touch=null;const start=e=>{const p=e.touches?.[0];if(p)touch=[p.clientX,p.clientY];};const end=e=>{if(!touch)return;const p=e.changedTouches?.[0];if(!p)return;const dx=p.clientX-touch[0],dy=p.clientY-touch[1];if(Math.abs(dx)>Math.abs(dy))keyHandler({key:dx>0?"ArrowRight":"ArrowLeft",preventDefault(){}});else keyHandler({key:dy>0?"ArrowDown":"ArrowUp",preventDefault(){}});touch=null;};canvas.addEventListener("touchstart",start,{passive:true});canvas.addEventListener("touchend",end,{passive:true});
    reset(); const unbind=bindRestart(reset);cleanup=()=>{clearInterval(timer);window.removeEventListener("keydown",keyHandler);help.removeEventListener("click",dpad);canvas.removeEventListener("touchstart",start);canvas.removeEventListener("touchend",end);unbind();};
  }
  function run2048(stage, help) {
    let board, score=0, over=false;
    stage.innerHTML='<div class="gomogie-2048-score">Score <strong data-score>0</strong></div><div class="gomogie-2048-board" data-board></div>';
    const boardEl=stage.querySelector("[data-board]");
    function addTile(){const empty=[];board.forEach((row,y)=>row.forEach((v,x)=>{if(!v)empty.push([x,y]);}));if(empty.length){const [x,y]=empty[Math.floor(Math.random()*empty.length)];board[y][x]=Math.random()<.9?2:4;}}
    function reset(){board=Array.from({length:4},()=>[0,0,0,0]);score=0;over=false;addTile();addTile();draw();}
    function draw(){stage.querySelector("[data-score]").textContent=score;boardEl.innerHTML=board.flat().map(v=>'<div class="gomogie-2048-tile t'+(v?Math.min(v,2048):0)+'">'+(v||"")+'</div>').join("");}
    function move(dir){if(over)return;let changed=false;for(let i=0;i<4;i++){let vals=[];for(let j=0;j<4;j++){const x=dir==="left"?j:dir==="right"?3-j:i,y=dir==="up"?j:dir==="down"?3-j:i;vals.push(board[y][x]);}const compact=vals.filter(Boolean);for(let k=0;k<compact.length-1;k++)if(compact[k]===compact[k+1]){compact[k]*=2;score+=compact[k];compact.splice(k+1,1);}while(compact.length<4)compact.push(0);for(let j=0;j<4;j++){const x=dir==="left"?j:dir==="right"?3-j:i,y=dir==="up"?j:dir==="down"?3-j:i;if(board[y][x]!==compact[j])changed=true;board[y][x]=compact[j];}}if(changed){addTile();draw();if(!board.some(r=>r.includes(0))&&!["left","right","up","down"].some(d=>canMove(d)))over=true;if(over)help.textContent="No more moves. Restart to play again.";}}
    function canMove(dir){const copy=board.map(r=>r.slice());let possible=false;for(let i=0;i<4;i++){let a=[];for(let j=0;j<4;j++){const x=dir==="left"?j:dir==="right"?3-j:i,y=dir==="up"?j:dir==="down"?3-j:i;a.push(copy[y][x]);}if(a.some((v,j)=>j&&v===a[j-1]))possible=true;}return possible;}
    const key=e=>{const d={ArrowLeft:"left",ArrowRight:"right",ArrowUp:"up",ArrowDown:"down"}[e.key];if(d){e.preventDefault();move(d);}};
    window.addEventListener("keydown",key);
    help.innerHTML='Use arrow keys, swipe or tap controls. <div class="gomogie-arcade-dpad"><button data-dir="up">↑</button><div><button data-dir="left">←</button><button data-dir="down">↓</button><button data-dir="right">→</button></div></div>';
    const click=e=>{const b=e.target.closest("[data-dir]");if(b)move(b.dataset.dir);};help.addEventListener("click",click);
    let sx=0,sy=0;const ts=e=>{sx=e.touches[0].clientX;sy=e.touches[0].clientY;};const te=e=>{const dx=e.changedTouches[0].clientX-sx,dy=e.changedTouches[0].clientY-sy;if(Math.max(Math.abs(dx),Math.abs(dy))>24)move(Math.abs(dx)>Math.abs(dy)?(dx>0?"right":"left"):(dy>0?"down":"up"));};boardEl.addEventListener("touchstart",ts,{passive:true});boardEl.addEventListener("touchend",te,{passive:true});
    reset();const unbind=bindRestart(reset);cleanup=()=>{window.removeEventListener("keydown",key);help.removeEventListener("click",click);boardEl.removeEventListener("touchstart",ts);boardEl.removeEventListener("touchend",te);unbind();};
  }
  function runMemory(stage, help) {
    const symbols=["🍉","🚀","🎮","⭐","🍀","🎧","🐼","⚡"];let deck,first,lock,moves,matches;
    stage.innerHTML='<div class="gomogie-memory-stats">Moves <strong data-moves>0</strong><span>Pairs <strong data-pairs>0/8</strong></span></div><div class="gomogie-memory-board" data-board></div>';
    const board=stage.querySelector("[data-board]");
    function reset(){deck=[...symbols,...symbols].sort(()=>Math.random()-.5).map((v,i)=>({v,i,open:false,done:false}));first=null;lock=false;moves=0;matches=0;draw();}
    function draw(){stage.querySelector("[data-moves]").textContent=moves;stage.querySelector("[data-pairs]").textContent=matches+"/8";board.innerHTML=deck.map((c,i)=>'<button type="button" class="gomogie-memory-card '+(c.open||c.done?"revealed":"")+'" data-card="'+i+'" aria-label="'+(c.open||c.done?c.v:"Hidden card")+'">'+(c.open||c.done?c.v:"?")+'</button>').join("");}
    function flip(i){if(lock||deck[i].open||deck[i].done)return;deck[i].open=true;if(first===null){first=i;draw();return;}moves++;if(deck[first].v===deck[i].v){deck[first].done=true;deck[i].done=true;matches++;first=null;draw();if(matches===8)help.textContent="Perfect match! You cleared the board in "+moves+" moves.";}else{lock=true;draw();const a=first,b=i;const t=setTimeout(()=>{deck[a].open=false;deck[b].open=false;first=null;lock=false;draw();},700);pendingTimer=t;}}
    let pendingTimer;
    const click=e=>{const b=e.target.closest("[data-card]");if(b)flip(Number(b.dataset.card));};board.addEventListener("click",click);help.textContent="Find all eight matching pairs.";
    reset();const unbind=bindRestart(()=>{clearTimeout(pendingTimer);reset();help.textContent="Find all eight matching pairs.";});cleanup=()=>{clearTimeout(pendingTimer);board.removeEventListener("click",click);unbind();};
  }
  function runBreakout(stage, help) {
    const canvas=document.createElement("canvas");canvas.width=420;canvas.height=360;canvas.className="gomogie-arcade-canvas";stage.innerHTML='<div class="gomogie-arcade-score">Bricks <strong data-bricks>24</strong></div>';stage.appendChild(canvas);const ctx=canvas.getContext("2d");
    let paddle,ball,bricks,raf,keys={},running=true,won=false,over=false;
    function reset(){paddle={x:170,w:80};ball={x:210,y:280,dx:3,dy:-3,r:7};bricks=[];for(let y=0;y<4;y++)for(let x=0;x<6;x++)bricks.push({x:12+x*66,y:35+y*23,w:58,h:14,on:true});won=false;over=false;running=true;stage.querySelector("[data-bricks]").textContent=24;draw();}
    function draw(){ctx.fillStyle="#091a23";ctx.fillRect(0,0,420,360);bricks.forEach((b,i)=>{if(!b.on)return;ctx.fillStyle=["#13b8a3","#1d9fba","#6787dd","#a477db"][Math.floor(i/6)];ctx.fillRect(b.x,b.y,b.w,b.h);});ctx.fillStyle="#7af2d7";ctx.fillRect(paddle.x,330,paddle.w,9);ctx.fillStyle="#ffca70";ctx.beginPath();ctx.arc(ball.x,ball.y,ball.r,0,Math.PI*2);ctx.fill();if(over||won){ctx.fillStyle="rgba(0,0,0,.65)";ctx.fillRect(0,0,420,360);ctx.fillStyle="#fff";ctx.textAlign="center";ctx.font="bold 24px system-ui";ctx.fillText(won?"You cleared it!":"Game over",210,175);ctx.font="13px system-ui";ctx.fillText("Tap Restart to play again",210,200);}}
    function tick(){if(!running)return;paddle.x=Math.max(0,Math.min(420-paddle.w,paddle.x+(keys.left?-6:0)+(keys.right?6:0)));ball.x+=ball.dx;ball.y+=ball.dy;if(ball.x<ball.r||ball.x>420-ball.r)ball.dx*=-1;if(ball.y<ball.r)ball.dy*=-1;if(ball.y+ball.r>330&&ball.x>paddle.x&&ball.x<paddle.x+paddle.w){ball.dy=-Math.abs(ball.dy);ball.dx+=(ball.x-(paddle.x+paddle.w/2))*.045;}if(ball.y>365){over=true;running=false;}for(const b of bricks){if(b.on&&ball.x>b.x&&ball.x<b.x+b.w&&ball.y-ball.r<b.y+b.h&&ball.y+ball.r>b.y){b.on=false;ball.dy*=-1;const left=bricks.filter(x=>x.on).length;stage.querySelector("[data-bricks]").textContent=left;if(!left){won=true;running=false;}break;}}draw();if(running)raf=requestAnimationFrame(tick);}
    const key=e=>{if(["ArrowLeft","ArrowRight","a","d"].includes(e.key)){keys[e.key==="ArrowLeft"||e.key==="a"?"left":"right"]=e.type!=="keyup";e.preventDefault();}};window.addEventListener("keydown",key);window.addEventListener("keyup",key);
    const pointer=e=>{const rect=canvas.getBoundingClientRect();paddle.x=Math.max(0,Math.min(420-paddle.w,(e.clientX-rect.left)/rect.width*420-paddle.w/2));};canvas.addEventListener("pointermove",pointer);
    help.textContent="Move with ← → keys or drag your finger across the game.";
    function start(){cancelAnimationFrame(raf);reset();raf=requestAnimationFrame(tick);}
    reset();raf=requestAnimationFrame(tick);const unbind=bindRestart(start);cleanup=()=>{running=false;cancelAnimationFrame(raf);window.removeEventListener("keydown",key);window.removeEventListener("keyup",key);canvas.removeEventListener("pointermove",pointer);unbind();};
  }
  window.GomoGieArcade = { open(game) { if(game) launch(game); else showLibrary(); }, close };
})();