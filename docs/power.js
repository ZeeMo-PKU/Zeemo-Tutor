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
let activeRole=0, mode='sample', answer='', feedback='你算出了 5 Ω 处的功率，也检查了终点。把手指放在图中的 55 Ω，沿着电阻丝走到 5 Ω。经过 20 Ω 的那一刻，变阻器还能满足限制吗？';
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
function render(){
 const sample=mode==='sample', writing=mode==='write',correct=Number(answer)===3.75;
 document.querySelector('nav').innerHTML=roles.map((r,i)=>`<button aria-pressed="${i===activeRole}" onclick="activeRole=${i};render()">${r}</button>`).join('');
 const review=sample?`
 <h2>小雨的作答</h2>
 <p>“由两组数据算得 R₀ = 20 Ω，U = 15 V。电流最大是 0.60 A。此时 R = 5 Ω，电压表读 3 V，变阻器功率为 1.8 W，都没超限。所以最大功率是 15 × 0.60 = 9 W。”</p>
 <div class="points"><div class="point miss">原作答<b class="wrong">9 W</b></div><div class="point">正确答案<b class="right">3.75 W</b></div></div>
 <b>过程评分　5 / 10 分</b>
 <p class="right">+3　反推电阻与电源电压</p><p class="right">+2　验证候选终点的读数</p>
 <p class="wrong">−3　遗漏连续移动的限制</p><p class="wrong">−2　最大功率结论有误</p>`:
 `<h2>${correct?'回答正确':'需要订正'}</h2><p>你的答案　${Number(answer)} W</p><p class="right">正确答案　3.75 W</p>
 <p>${correct?'你找到了从起点能到达的极限。请核对下方推导，确认没有漏掉另一段区间。':Number(answer)===9?'5 Ω 处的输出确实是 9 W。试着把滑片从 55 Ω 移过去，观察途中发生了什么。':Number(answer)===2.5?'2.50 W 限制的是变阻器自身的功率，题目求的是电源的总输出。':'先找出能够从起点连续到达的最大电流，再乘电源电压。'}</p>`;
 const evaluation=activeRole===1?'<textarea aria-label="教师评价" maxlength="280" rows="5"></textarea><button class="primary" onclick="feedback=document.querySelector(&quot;textarea&quot;).value.trim();activeRole=0;render()">保存并查看学生端</button>':'<p id="comment"></p>';
 const form=activeRole===0?`<form id="attempt"><h2>只填一个最终答案</h2><label>最大输出功率（W）<input type="number" step="any" min="0" required inputmode="decimal" oninput="answer=this.value"></label><button class="primary">提交并看解析</button><small>自主作答只核对数值。过程评分见示例答卷。</small></form>`:'<p>学生尚未提交，切回学生端可继续作答。</p>';
 document.getElementById('screen').innerHTML=`<div class="row"><div><small>九年级物理　/　${['我的作业','作业批改','孩子的学习记录'][activeRole]}</small><h1>动态电路 · 电源最多能输出多少瓦？</h1></div><span class="tag">${sample?'批改样卷':writing?'自主作答':'已批改'}</span></div>
 <div class="grid"><div>${problem}${writing?'':simulator+solution}</div>
 <aside>${writing?form:review+'<hr><h2>教师评价</h2>'+evaluation+'<hr><button class="primary" onclick="mode=\'write\';activeRole=0;answer=feedback=\'\';render();window.scrollTo(0,0)">自己做一遍</button>'}
 ${sample?'':'<p><a href="challenge.html">恢复示例答卷</a></p>'}</aside></div>`;
 if(!writing)measure(55);
 if(document.querySelector('textarea'))document.querySelector('textarea').value=feedback;
 if(document.getElementById('comment'))document.getElementById('comment').textContent=feedback||'暂无评语，可切换到教师端添加。';
 const attempt=document.getElementById('attempt');
 if(attempt){
   attempt.querySelector('input').value=answer;
   attempt.onsubmit=e=>{e.preventDefault();mode='result';render();window.scrollTo(0,0)};
 }
}
render();
