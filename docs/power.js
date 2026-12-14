const circuit = `<svg viewBox="0 0 390 178" role="img" aria-label="恒压电源、电流表、定值电阻和滑动变阻器串联，电压表并联在变阻器接入部分两端">
 <g fill="none" stroke="#244d76" stroke-width="2.6" stroke-linejoin="round">
 <path d="M185 151H28V54H48 M84 54H107 M171 54H225 M208 54V112H254 M290 112H364V54H350 M364 54V151H197 M185 133V169 M197 141V161"/>
 <rect x="107" y="44" width="64" height="20" fill="#dae9fb"/>
 <rect x="225" y="44" width="112" height="20" fill="#fff"/>
 <path id="track" stroke="#22826a" stroke-width="12" d="M226 54H286.5"/>
 <path id="slider" d="M350 54V24H286.5V42"/><path id="arrow" fill="#244d76" d="M281.5 36L286.5 43L291.5 36Z"/>
 <circle cx="66" cy="54" r="18"/><circle cx="272" cy="112" r="18"/>
 <circle cx="208" cy="54" r="2.5" fill="#244d76"/><circle cx="364" cy="54" r="2.5" fill="#244d76"/></g>
 <g text-anchor="middle" font-size="16" fill="#193c60"><text x="66" y="60">A</text><text x="272" y="118">V</text><text x="139" y="33">R₀</text><text x="280" y="86" id="rlabel">R = 55 Ω</text><text x="151" y="140">+</text><text x="231" y="140">−</text><text x="150" y="110">U</text></g></svg>`;
const roles=['学生','教师','家长'];
let activeRole=0, selected=-1, submitted=false, feedback='';
const problem=`
<section>
<h2>实验记录</h2>
<p>电源电压 U 恒定，定值电阻 R₀ 未知。变阻器 R 可在 0～100 Ω 内连续调节。两表均为理想电表，忽略导线电阻。</p>
<figure>${circuit}</figure>
<table><caption>同一电路分别设定阻值后测得的数据</caption>
<tr><th>接入阻值</th><td>5 Ω</td><td>55 Ω</td></tr>
<tr><th>电流表示数</th><td>0.60 A</td><td>0.20 A</td></tr></table>
<p>本次从 <b>55 Ω</b> 出发，全程通电，只能连续移动滑片。电流表示数不得超过 0.60 A，电压表示数不得超过 12 V，且变阻器接入部分的瞬时功率不得超过 2.50 W。</p>
<div class="note"><b>在整个调节过程都满足以上条件的前提下，电源输出功率的最大值是多少？</b></div>
</section>`;
const solution=`
<section class="case">
<h2>解题关键 · 终点合格，途中也要合格</h2>
<p>把滑片直接放在 5 Ω 再通电，的确能得到 9 W。但从 55 Ω 连续移过去，一定会经过 20 Ω。此时电流为 0.375 A，变阻器功率为 0.375² × 20 = 2.8125 W，已经超过 2.50 W。</p>
<h3>由两次读数还原电路</h3>
<p>两次实验的电源电压相同。按串联电路的欧姆定律列式。</p>
<div class="math">0.60(R₀ + 5) = 0.20(R₀ + 55)<br>0.40R₀ = 8，得到 R₀ = 20 Ω<br>U = 0.60 × (20 + 5) = 15 V</div>
<h3>用同一个电流表示三条限制</h3>
<p>电源功率为 15I，电流越大，输出功率越大。电流表要求 I ≤ 0.60 A。电压表测变阻器两端，示数为 15 − 20I，不能超过 12 V，所以 I ≥ 0.15 A。</p>
<p>最容易漏掉的是变阻器自身的功率。把电压乘电流，整理成两个因式的乘积。</p>
<div class="math">I(15 − 20I) ≤ 2.50<br>20(I − 0.25)(I − 0.50) ≥ 0</div>
<p>当电流介于 0.25 A 和 0.50 A 之间时，两个括号一正一负，乘积小于零。结合两只表的限制，只有 <b>0.15～0.25 A</b> 和 <b>0.50～0.60 A</b> 两段符合要求。对应的阻值都在铭牌范围内。</p>
<h3>用起点筛掉到不了的那一段</h3>
<p>起点电流为 0.20 A，位于第一段。电阻连续变化，电流也连续变化，无法跳到第二段。沿着第一段把电流增大到 0.25 A，恰好抵达边界。</p>
<div class="math">R = 15 ÷ 0.25 − 20 = 40 Ω<br>电压表示数为 15 − 20 × 0.25 = 10 V<br>变阻器功率为 10 × 0.25 = 2.50 W</div>
<p>从 55 Ω 到 40 Ω 的整段都满足限制，边界也允许取到。因此最大输出功率为 <b class="right">15 × 0.25 = 3.75 W</b>。</p>
</section>`;
const simulator=`
<section class="case">
<h2>验算 · 从 55 Ω 出发</h2>
<p>拖动滑片或选择一个位置。虚线表示连续移动时必须经过的路径。下方读数按理想电路计算，越限位置仅用于演示。</p>
<div class="scale"><div id="pathline"></div><div id="marker"></div></div>
<input type="range" min="0" max="100" step="1" value="55" id="r" aria-label="接入阻值，单位欧姆" oninput="measure(this.value)">
<div class="readings"><small>0 Ω</small><b id="position"></b><small>100 Ω</small></div>
<div class="presets">${[5,20,40,55,80].map(r=>`<button type="button" onclick="measure(${r})">${r} Ω</button>`).join('')}</div>
<div class="meters"><div>电流表<b id="amps"></b></div><div>电压表<b id="volts"></b></div><div>变阻器功率<b id="watts"></b></div><div>电源输出<b id="out"></b></div></div>
<p id="limit" aria-live="polite"></p>
</section>`;
function measure(value){
 const r=Number(value),i=15/(20+r),v=r*i,x=226+1.1*r;
 const el=id=>document.getElementById(id);
 el('r').value=r;
 el('slider').setAttribute('d',`M350 54V24H${x}V42`);
 el('arrow').setAttribute('transform',`translate(${x-286.5} 0)`);
 el('track').setAttribute('d','M226 54H'+x);
 el('rlabel').textContent='R = '+r+' Ω';
 el('position').textContent=r+' Ω';
 el('marker').style.left=r+'%';
 el('pathline').style.left=Math.min(55,r)+'%';
 el('pathline').style.width=Math.abs(55-r)+'%';
 el('amps').textContent=i.toFixed(3)+' A';
 el('volts').textContent=v.toFixed(2)+' V';
 el('watts').textContent=(v*i).toFixed(4)+' W';
 el('out').textContent=(15*i).toFixed(3)+' W';
 el('limit').className=r>=40&&r<=80?'right':'wrong';
 el('limit').textContent=r<5?'电流超过 0.60 A。':r<=10?'终点符合要求，但从 55 Ω 过来必须经过变阻器功率超限的区间，无法连续到达。':r<40?'变阻器功率超过 2.50 W。两只电表都在量程内，仍然不满足要求。':r===40?'恰好到达功率上限。再减小一点阻值，变阻器就会超限。':r<=80?'从 55 Ω 到这里，全程符合要求。':'电压超过 12 V。';
}
const options=[
 ['2.50 W','这是变阻器的功率上限。电源还要给定值电阻供电，所以总输出会更大。'],
 ['3.00 W','这是起点的输出功率。此时变阻器消耗 0.20² × 55 = 2.20 W，尚有调节空间。试着从 55 Ω 向左滑动。'],
 ['3.75 W','你找到了从 55 Ω 出发能达到的边界。此时变阻器接入 40 Ω，电流为 0.25 A。再减小一点阻值，变阻器就会超限。'],
 ['9.00 W','5 Ω 处确实能输出 9 W，且两表都在量程内。但从 55 Ω 移到那里必经 20 Ω，此时变阻器消耗 2.8125 W，超过 2.50 W。']
];
const key=2;
const label=i=>'ABCD'[i]+'　'+options[i][0];
function panel(){
 if(!submitted){
   if(activeRole!==0)return '<h2>等待学生提交</h2><p>提交后可在这里查看作答和教师评价。</p><hr><button class="primary" onclick="activeRole=0;render()">回到学生端作答</button>';
   return `<form id="quiz"><fieldset><legend>选择你的答案</legend>
   ${options.map((o,i)=>`<label class="option"><input type="radio" name="pick" required value="${i}" ${selected===i?'checked':''}><span>${label(i)}</span></label>`).join('')}
   </fieldset><button class="primary" ${selected<0?'disabled':''}>提交答案</button>
   <small>提交前可改选，提交后查看解析。</small></form>`;
 }
 const right=selected===key;
 const comment=activeRole===1?'<textarea maxlength="280" rows="4" aria-label="教师评价" placeholder="写下解题建议"></textarea><button type="button" class="primary" id="save">保存并查看学生端</button>':'<p id="comment"></p>';
 return `<h2 id="result" tabindex="-1" class="${right?'right':'wrong'}">${right?'回答正确 · 2 / 2 分':'需要订正 · 0 / 2 分'}</h2>
 <p>作答　<b>${label(selected)}</b></p>${right?'':`<p class="right">正确答案　<b>${label(key)}</b></p>`}
 <div class="note">${options[selected][1]}</div>
 <p><a href="#explain">查看完整推导 ↓</a></p>
 <hr><h2>教师评价</h2>${comment}<hr>
 <button class="primary" id="reset">重新作答</button>`;
}
function render(){
 document.querySelector('nav').innerHTML=roles.map((r,i)=>`<button aria-pressed="${i===activeRole}" onclick="activeRole=${i};render()">${r}</button>`).join('');
 document.getElementById('screen').innerHTML=`<div class="row"><div><small>九年级物理　/　${['我的作业','作业批改','孩子的学习记录'][activeRole]}</small><h1>动态电路 · 电源最多能输出多少瓦？</h1></div><span class="tag">单项选择 · 2 分</span></div>
 <div class="grid"><div>${problem}${submitted?simulator+solution:''}</div><aside>${panel()}</aside></div>`;
 const quiz=document.getElementById('quiz');
 if(quiz){
   quiz.onchange=e=>{selected=Number(e.target.value);quiz.querySelector('button').disabled=false};
   quiz.onsubmit=e=>{
     e.preventDefault();
     if(selected<0)return;
     submitted=true;
     render();
     const result=document.getElementById('result');
     result.focus({preventScroll:true});
     result.scrollIntoView({block:'nearest'});
   };
 }
 if(!submitted)return;
 document.querySelector('.case:last-child').id='explain';
 measure(55);
 document.getElementById('reset').onclick=()=>{
   selected=-1;activeRole=0;submitted=false;feedback='';render();window.scrollTo(0,0);
 };
 const editor=document.querySelector('textarea');
 if(editor){
   editor.value=feedback;
   document.getElementById('save').onclick=()=>{feedback=editor.value.trim();activeRole=0;render()};
 }else document.getElementById('comment').textContent=feedback||'暂无评语，可切换到教师端添加。';
}
render();
