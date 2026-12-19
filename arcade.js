(() => {
  const games = [
    { id: "snake", name: "Snake", genre: "Classic arcade", icon: "🐍", tone: "snake", description: "Eat, grow and avoid your tail." },
    { id: "2048", name: "2048", genre: "Puzzle", icon: "🔢", tone: "tiles", description: "Merge matching tiles to reach 2048." },
    { id: "memory", name: "Memory Match", genre: "Brain game", icon: "🧠", tone: "memory", description: "Flip cards and find every pair." },
    { id: "breakout", name: "Brick Breaker", genre: "Arcade", icon: "🧱", tone: "breakout", description: "Bounce the ball and clear the bricks." },
    { id: "tictactoe", name: "Tic-Tac-Toe", genre: "Strategy", icon: "❎", tone: "tiles", description: "Challenge yourself or a friend." },
    { id: "pong", name: "Pong", genre: "Classic arcade", icon: "🏓", tone: "breakout", description: "Keep the ball in play." },
    { id: "whack", name: "Whack-a-Mole", genre: "Quick reflex", icon: "🐹", tone: "memory", description: "Tap the mole before it hides." },
    { id: "reaction", name: "Reaction Test", genre: "Brain game", icon: "⚡", tone: "snake", description: "Test how fast you can react." },
    { id: "sudoku", name: "Sudoku", genre: "Number puzzle", icon: "🔢", tone: "tiles", description: "Solve a complete 9×9 Sudoku with notes and hints." },
    { id: "pokemon", name: "Pokémon Showdown", genre: "Pokémon battle", icon: "⚔️", tone: "memory", description: "Play Pokémon battles online without downloading ROMs." },
    { id: "homebrew", name: "GB / GBC Homebrew", genre: "Retro library", icon: "🎮", tone: "tiles", description: "Discover independent Game Boy games." }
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
    if (id === "tictactoe") runTicTacToe(stage, help);
    if (id === "pong") runPong(stage, help);
    if (id === "whack") runWhack(stage, help);
    if (id === "reaction") runReaction(stage, help);
    if (id === "homebrew") runHomebrew(stage, help);
    if (id === "sudoku") runSudoku(stage, help);
    if (id === "pokemon") runPokemon(stage, help);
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

  function runTicTacToe(stage, help) {
    let cells, turn, done, mode = "cpu";
    stage.innerHTML = '<div class="gomogie-memory-stats"><span>Mode <strong data-mode>Vs computer</strong></span><span>Turn <strong data-turn>X</strong></span></div><div class="gomogie-ttt-board" data-board></div><div class="gomogie-ttt-modes"><button type="button" data-mode="cpu">Vs computer</button><button type="button" data-mode="two">2 players</button></div>';
    const board=stage.querySelector("[data-board]");
    const wins=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
    function result(){for(const line of wins){if(cells[line[0]]&&cells[line[0]]===cells[line[1]]&&cells[line[1]]===cells[line[2]])return cells[line[0]];}return cells.every(Boolean)?"draw":null;}
    function draw(){board.innerHTML=cells.map((v,i)=>'<button type="button" class="gomogie-ttt-cell '+(v?"filled":"")+'" data-cell="'+i+'">'+(v||"")+'</button>').join("");stage.querySelector("[data-turn]").textContent=turn;stage.querySelector("[data-mode]").textContent=mode==="cpu"?"Vs computer":"2 players";}
    function finish(){const r=result();if(!r)return false;done=true;help.textContent=r==="draw"?"It's a draw!":r+" wins!";return true;}
    function play(i){if(done||cells[i])return;cells[i]=turn;if(finish()){draw();return;}turn=turn==="X"?"O":"X";draw();if(mode==="cpu"&&turn==="O"){const empty=cells.map((v,j)=>v?null:j).filter(v=>v!==null);const move=empty.find(j=>wins.some(line=>line.includes(j)&&line.filter(k=>cells[k]==="O").length===2))??empty.find(j=>wins.some(line=>line.includes(j)&&line.filter(k=>cells[k]==="X").length===2))??(cells[4]===null?4:empty[Math.floor(Math.random()*empty.length)]);if(move!==undefined){cells[move]="O";if(!finish())turn="X";draw();}}}
    const click=e=>{const b=e.target.closest("[data-cell]");if(b)play(Number(b.dataset.cell));const m=e.target.closest("[data-mode]");if(m){mode=m.dataset.mode;reset();}};
    function reset(){cells=Array(9).fill(null);turn="X";done=false;help.textContent="Get three in a row to win.";draw();}
    stage.addEventListener("click",click);reset();const unbind=bindRestart(reset);cleanup=()=>{stage.removeEventListener("click",click);unbind();};
  }
  function runPong(stage, help) {
    const canvas=document.createElement("canvas");canvas.width=420;canvas.height=320;canvas.className="gomogie-arcade-canvas";stage.innerHTML='<div class="gomogie-arcade-score"><span>You <strong data-you>0</strong></span><span>CPU <strong data-cpu>0</strong></span></div>';stage.appendChild(canvas);const ctx=canvas.getContext("2d");
    let player, cpu, ball, scoreYou, scoreCpu, raf, keys={}, running=true;
    function reset(){player=135;cpu=135;ball={x:210,y:160,dx:3.4,dy:2.4};scoreYou=0;scoreCpu=0;running=true;stage.querySelector("[data-you]").textContent="0";stage.querySelector("[data-cpu]").textContent="0";draw();}
    function draw(){ctx.fillStyle="#091a23";ctx.fillRect(0,0,420,320);ctx.setLineDash([8,9]);ctx.strokeStyle="rgba(255,255,255,.3)";ctx.beginPath();ctx.moveTo(210,0);ctx.lineTo(210,320);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle="#7af2d7";ctx.fillRect(12,player,9,58);ctx.fillStyle="#ffbf70";ctx.fillRect(399,cpu,9,58);ctx.fillStyle="#fff";ctx.beginPath();ctx.arc(ball.x,ball.y,7,0,Math.PI*2);ctx.fill();}
    function tick(){if(!running)return;player=Math.max(0,Math.min(262,player+(keys.up?-5:0)+(keys.down?5:0)));cpu+=((ball.y-29)-cpu)*.055;cpu=Math.max(0,Math.min(262,cpu));ball.x+=ball.dx;ball.y+=ball.dy;if(ball.y<7||ball.y>313)ball.dy*=-1;if(ball.dx<0&&ball.x<29&&ball.y>player-4&&ball.y<player+62){ball.dx=Math.abs(ball.dx)*1.03;ball.dy+=(ball.y-(player+29))*.045;}if(ball.dx>0&&ball.x>391&&ball.y>cpu-4&&ball.y<cpu+62){ball.dx=-Math.abs(ball.dx)*1.03;ball.dy+=(ball.y-(cpu+29))*.045;}if(ball.x<0){scoreCpu++;stage.querySelector("[data-cpu]").textContent=scoreCpu;ball={x:210,y:160,dx:3,dy:2};}if(ball.x>420){scoreYou++;stage.querySelector("[data-you]").textContent=scoreYou;ball={x:210,y:160,dx:-3,dy:2};}draw();raf=requestAnimationFrame(tick);}
    const key=e=>{if(["ArrowUp","ArrowDown","w","s"].includes(e.key)){keys.up=e.key==="ArrowUp"||e.key==="w"?e.type!=="keyup":keys.up;keys.down=e.key==="ArrowDown"||e.key==="s"?e.type!=="keyup":keys.down;e.preventDefault();}};window.addEventListener("keydown",key);window.addEventListener("keyup",key);
    const pointer=e=>{const rect=canvas.getBoundingClientRect();player=Math.max(0,Math.min(262,(e.clientY-rect.top)/rect.height*320-29));};canvas.addEventListener("pointermove",pointer);
    help.textContent="Move with ↑ ↓ or W/S. On touch screens, move your finger over the left side.";function start(){cancelAnimationFrame(raf);reset();raf=requestAnimationFrame(tick);}reset();raf=requestAnimationFrame(tick);const unbind=bindRestart(start);cleanup=()=>{running=false;cancelAnimationFrame(raf);window.removeEventListener("keydown",key);window.removeEventListener("keyup",key);canvas.removeEventListener("pointermove",pointer);unbind();};
  }
  function runWhack(stage, help) {
    let score=0,time=20,active=-1,clock,spawn,locked=false;
    stage.innerHTML='<div class="gomogie-memory-stats"><span>Score <strong data-score>0</strong></span><span>Time <strong data-time>20s</strong></span></div><div class="gomogie-mole-board" data-board></div>';
    const board=stage.querySelector("[data-board]");
    function draw(){board.innerHTML=Array.from({length:9},(_,i)=>'<button type="button" class="gomogie-mole-hole" data-hole="'+i+'">'+(active===i?"🐹":"")+'</button>').join("");stage.querySelector("[data-score]").textContent=score;stage.querySelector("[data-time]").textContent=time+"s";}
    function step(){if(locked)return;active=Math.floor(Math.random()*9);draw();}
    function end(){locked=true;clearInterval(clock);clearInterval(spawn);active=-1;draw();help.textContent="Time's up! Final score: "+score+". Press Restart to play again.";}
    function reset(){clearInterval(clock);clearInterval(spawn);score=0;time=20;active=-1;locked=false;draw();help.textContent="Tap the mole as quickly as you can!";clock=setInterval(()=>{time--;draw();if(time<=0)end();},1000);spawn=setInterval(step,750);step();}
    const click=e=>{const b=e.target.closest("[data-hole]");if(!b||locked)return;const i=Number(b.dataset.hole);if(i===active){score++;active=-1;draw();}};board.addEventListener("click",click);reset();const unbind=bindRestart(reset);cleanup=()=>{clearInterval(clock);clearInterval(spawn);board.removeEventListener("click",click);unbind();};
  }
  function runReaction(stage, help) {
    let state="ready",startAt=0,timer=null,best=null;
    stage.innerHTML='<div class="gomogie-reaction-panel"><div class="gomogie-reaction-message" data-message>Ready?</div><button type="button" class="gomogie-reaction-button" data-tap>Start test</button><div class="gomogie-reaction-best" data-best>Tap when the panel turns green.</div></div>';
    const button=stage.querySelector("[data-tap]"),message=stage.querySelector("[data-message]"),bestEl=stage.querySelector("[data-best]");
    function reset(){clearTimeout(timer);state="ready";message.textContent="Ready?";button.textContent="Start test";button.className="gomogie-reaction-button";bestEl.textContent=best===null?"Tap when the panel turns green.":"Best: "+best+" ms";help.textContent="Wait for green, then tap as quickly as possible.";}
    const click=()=>{if(state==="ready"){state="waiting";message.textContent="Wait for green…";button.textContent="Wait…";button.className="gomogie-reaction-button waiting";timer=setTimeout(()=>{state="go";startAt=performance.now();message.textContent="TAP NOW!";button.textContent="TAP!";button.className="gomogie-reaction-button go";},900+Math.random()*2600);}else if(state==="waiting"){clearTimeout(timer);state="ready";message.textContent="Too soon!";button.textContent="Try again";button.className="gomogie-reaction-button";}else if(state==="go"){const ms=Math.round(performance.now()-startAt);best=best===null?ms:Math.min(best,ms);state="result";message.textContent=ms+" ms";button.textContent="Try again";button.className="gomogie-reaction-button";bestEl.textContent="Best: "+best+" ms";help.textContent=ms<220?"Lightning fast!":ms<320?"Nice reaction!":"Keep practising!";}else reset();};
    button.addEventListener("click",click);reset();const unbind=bindRestart(reset);cleanup=()=>{clearTimeout(timer);button.removeEventListener("click",click);unbind();};
  }



  function runSudoku(stage, help) {
    const puzzle="530070000600195000098000060800060003400803001700020006060000280000419005000080079";
    const solution="534678912672195348198342567859761423426853791713924856961537284287419635345286179";
    let board=[],selected=0,notes=false;
    stage.innerHTML='<div class="gomogie-sudoku-toolbar"><span>Difficulty <strong>Easy</strong></span><button type="button" data-sudoku-notes>Notes: Off</button><button type="button" data-sudoku-hint>Hint</button><button type="button" data-sudoku-reset>Restart puzzle</button></div><div class="gomogie-sudoku-grid" data-sudoku-grid role="grid" aria-label="Sudoku board"></div><div class="gomogie-sudoku-numbers">'+Array.from({length:9},(_,i)=>'<button type="button" data-number="'+(i+1)+'">'+(i+1)+'</button>').join('')+'<button type="button" data-erase>⌫</button></div>';
    const grid=stage.querySelector("[data-sudoku-grid]");
    function load(){board=puzzle.split("").map((v,i)=>({v:v==="0"?0:Number(v),given:v!=="0",notes:[]}));selected=0;draw();}
    function draw(){grid.innerHTML=board.map((c,i)=>'<button type="button" role="gridcell" class="gomogie-sudoku-cell '+(c.given?'given ':'')+(i===selected?'selected':'')+(c.v?'':' empty')+'" data-cell="'+i+'">'+(c.v|| (c.notes.length?'<small>'+c.notes.join('')+'</small>':''))+'</button>').join('');}
    function valid(i,n){const r=Math.floor(i/9),c=i%9;for(let k=0;k<9;k++){if(board[r*9+k].v===n||board[k*9+c].v===n)return false;}const br=Math.floor(r/3)*3,bc=Math.floor(c/3)*3;for(let y=0;y<3;y++)for(let x=0;x<3;x++)if(board[(br+y)*9+bc+x].v===n)return false;return true;}
    function put(n){const cell=board[selected];if(!cell||cell.given)return;if(notes&&!cell.v){cell.notes=cell.notes.includes(n)?cell.notes.filter(x=>x!==n):[...cell.notes,n].sort();}else{cell.v=n;cell.notes=[];}draw();if(board.every(c=>c.v)&&board.every((c,i)=>{const v=c.v;board[i].v=0;const ok=valid(i,v);board[i].v=v;return ok;}))help.textContent="Puzzle solved — excellent work!";}
    stage.addEventListener("click",e=>{const cell=e.target.closest("[data-cell]");if(cell){selected=Number(cell.dataset.cell);draw();return;}const num=e.target.closest("[data-number]");if(num){put(Number(num.dataset.number));return;}if(e.target.closest("[data-erase]")){if(!board[selected].given){board[selected].v=0;board[selected].notes=[];draw();}return;}if(e.target.closest("[data-sudoku-notes]")){notes=!notes;e.target.textContent="Notes: "+(notes?"On":"Off");return;}if(e.target.closest("[data-sudoku-reset]")){load();help.textContent="Puzzle restarted. Fill each row, column and 3×3 box with 1–9.";return;}if(e.target.closest("[data-sudoku-hint]")){const i=board.findIndex(c=>!c.given&&!c.v);if(i>=0){selected=i;board[i].v=Number(solution[i]);draw();}return;}});
    const key=e=>{if(e.key>="1"&&e.key<="9")put(Number(e.key));else if(["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();selected=Math.max(0,Math.min(80,selected+({ArrowUp:-9,ArrowDown:9,ArrowLeft:-1,ArrowRight:1}[e.key])));draw();}};
    window.addEventListener("keydown",key);load();help.textContent="Select a cell, then tap a number. Notes and Hint are available; keyboard arrows and 1–9 also work.";
    cleanup=()=>{window.removeEventListener("keydown",key);};
  }
  function runPokemon(stage, help) {
    stage.innerHTML='<div class="gomogie-pokemon-launch"><div class="gomogie-pokemon-mark">Pokémon</div><h3>Pokémon Showdown</h3><p>Build a team and battle other players or test teams. No ROM file, upload or emulator setup required.</p><a href="https://play.pokemonshowdown.com/" target="_blank" rel="noopener noreferrer">Play Pokémon Showdown ↗</a><small>Browser-based Pokémon battle simulator. Opens in a new tab.</small></div>';
    help.textContent="Play Pokémon battles online without uploading a ROM. Main-series adventure ROMs are copyrighted and are not bundled.";
  }
  function runHomebrew(stage, help) {
    const entries = [
      {name:"Lunar Lancer",system:"Game Boy · Shooter",creator:"Jonas Fischbach",url:"https://jonas-fischbach.itch.io/lunar-lancer",tag:"Free ROM",description:"A space shooter with five stages, boss battles and an original soundtrack."},
      {name:"Retroid",system:"Game Boy · Arcade",creator:"Jonas Fischbach",url:"https://jonas-fischbach.itch.io/retroid",tag:"Free ROM",description:"A Breakout-style game with 20 stages, power-ups and a boss battle."},
      {name:"Into the Blue",system:"Game Boy · Puzzle",creator:"Jonas Fischbach",url:"https://jonas-fischbach.itch.io/into-the-blue",tag:"Free ROM",description:"A match-three puzzle game with multiple speed and difficulty levels."},
      {name:"Tobu Tobu Girl Deluxe",system:"Game Boy Color · Platformer",creator:"Tangram Games",url:"https://tangramgames.itch.io/tobu-tobu-girl-deluxe",tag:"Open source",description:"A colourful platform adventure; code is MIT and assets are CC BY 4.0."}
    ];
    stage.innerHTML='<div class="gomogie-homebrew-heading"><div><span class="gomogie-arcade-kicker">INDEPENDENT RETRO GAMES</span><h3>Game Boy Homebrew Library</h3><p>Curated independent games for original Game Boy and Game Boy Color.</p></div><a href="https://hh.gbdev.io/" target="_blank" rel="noopener noreferrer">Browse Homebrew Hub ↗</a></div><div class="gomogie-homebrew-grid">'+entries.map((g,i)=>'<article class="gomogie-homebrew-card"><div class="gomogie-homebrew-art art-'+i+'"><span>'+(i===0?'🚀':i===1?'🧱':i===2?'🧩':'🐈')+'</span><small>'+g.system.split(" · ")[0]+'</small></div><div class="gomogie-homebrew-copy"><span class="gomogie-homebrew-tag">'+g.tag+'</span><h4>'+g.name+'</h4><small>'+g.system+' · '+g.creator+'</small><p>'+g.description+'</p><a href="'+g.url+'" target="_blank" rel="noopener noreferrer">Official game page ↗</a></div></article>').join("")+'</div>';
    help.textContent="Choose a title to visit its creator's official page. ROM files remain hosted by their creators; GomoGie does not redistribute copyrighted game files.";
  }

  window.GomoGieArcade = { open(game) { if(game) launch(game); else showLibrary(); }, close };
})();