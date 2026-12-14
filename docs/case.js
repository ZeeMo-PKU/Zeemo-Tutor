const roles = ['学生','教师','家长'];
const sample = [0.4,12,10,100,30,4.8,300,1440];
const questions = [
  {
    title:'读出两表示数',
    prompt:'当变阻器接入 30 Ω 时，电流表和电压表的示数各是多少？',
    fields:[['电流表',0.4,'A',1],['电压表',12,'V',1]],
    steps:[
      '先看电流路径。电压表几乎没有电流通过，两个电阻串联，总电阻为 30 + 30 = 60 Ω。',
      '电流表测干路电流，I = 24 V ÷ 60 Ω = 0.4 A。',
      '电压表接在变阻器两端，Uᵣ = 0.4 A × 30 Ω = 12 V。两只电阻相等，各分得电源电压的一半，可以据此验算。'
    ],
    hints:['若得到 0.8 A，检查是否漏掉了串联的定值电阻。','沿电压表两根引线找端点。它只跨接变阻器，不能直接填电源电压。']
  },
  {
    title:'确定滑片可调范围',
    prompt:'同时满足两只电表的量程和变阻器的额定电流要求，R 接入电路的最小值和最大值各是多少？',
    fields:[['最小阻值',10,'Ω',2],['最大阻值',50,'Ω',2]],
    steps:[
      '找下限时看电流表。R 越小，总电流越大。电流表最多允许 0.6 A，比变阻器的 1 A 更严格。总电阻至少为 24 ÷ 0.6 = 40 Ω，减去定值电阻的 30 Ω，得 R ≥ 10 Ω。',
      '找上限时看电压表。R 越大，分得的电压越多。电压表示数达到 15 V 时，定值电阻两端还剩 24 − 15 = 9 V。串联电流为 9 ÷ 30 = 0.3 A。',
      '此时 R = 15 ÷ 0.3 = 50 Ω。再与铭牌允许的 0～100 Ω 取交集，得到 10 Ω ≤ R ≤ 50 Ω。两个端点都允许取到。'
    ],
    hints:['总电阻的下限是 40 Ω，其中已经包含了固定的 30 Ω。','铭牌给出器件自身的范围。若接入 100 Ω，电压表将读到 24 × 100 ÷ 130 ≈ 18.46 V，超过 15 V 量程。']
  },
  {
    title:'比较变阻器的功率',
    prompt:'只比较 R 为 10 Ω、30 Ω、50 Ω 的三个位置。在哪个位置变阻器的功率最大？最大功率是多少？',
    fields:[['对应阻值',30,'Ω',1],['变阻器功率',4.8,'W',1]],
    steps:[
      '移动滑片时，电流也随之改变。用 I = 24 ÷ (30 + R) 逐个求电流，再算变阻器本身的功率 Pᵣ = I²R。',
      '接入 10 Ω 时，0.6² × 10 = 3.6 W；接入 30 Ω 时，0.4² × 30 = 4.8 W；接入 50 Ω 时，0.3² × 50 = 4.5 W。',
      '三者中 4.8 W 最大。从 30 Ω 调到 50 Ω，阻值虽然增大，电流的平方却从 0.16 降到了 0.09，因此功率反而减小。'
    ],
    hints:['只有电流不变时，才能根据 P = I²R 直接断定电阻越大功率越大。','24 V 是整个串联电路的电压。用 U²/R 求变阻器功率时，要代入它自己分到的电压。']
  },
  {
    title:'计算整个电路的耗电量',
    prompt:'将 R 固定在 30 Ω，电路连续工作 5 分钟。换算成秒后，求整个电路消耗的电能。',
    fields:[['通电时间',300,'s',1],['总电能',2880,'J',1]],
    steps:[
      '时间换算为 5 × 60 = 300 s。用瓦特乘秒，结果的单位才是焦耳。',
      '题目问整个电路。电源电压为 24 V，第 1 问已求得 I = 0.4 A，所以总功率为 24 × 0.4 = 9.6 W。',
      'W = P总 × t = 9.6 × 300 = 2 880 J。也可以分别算两只电阻的耗电量。它们阻值相同，各消耗 1 440 J，相加正好是 2 880 J。'
    ],
    hints:['1 分钟等于 60 秒。','第 3 问算的是变阻器功率。若直接用 4.8 × 300，只计入了变阻器，漏掉了定值电阻。']
  }
];
const fields=questions.flatMap(q=>q.fields);
let view=0, answers=[...sample], graded=true, example=true;
let comment='你已经能用电流表找出阻值下限。再想一步，滑片向右移动时，哪只表会先超量程？最后一问请圈出“整个电路”，再选功率。';
const screenBox=document.querySelector('#screen');
const correct=i=>Number(answers[i])===fields[i][1];
const earned=i=>correct(i)?fields[i][3]:0;
const sum=q=>earned(2*q)+earned(2*q+1);
const total=q=>questions[q].fields.reduce((s,f)=>s+f[3],0);
function diagram(){
 return `<figure><svg viewBox="0 0 390 178" role="img" aria-label="24 伏电源、电流表、30 欧定值电阻和滑动变阻器串联，电压表并联在变阻器接入部分两端">
 <g fill="none" stroke="#244d76" stroke-width="2.6" stroke-linejoin="round">
 <path d="M185 151H28V54H48 M84 54H107 M171 54H225 M208 54V112H254 M290 112H364V54H350 M364 54V151H197 M185 133V169 M197 141V161"/>
 <rect x="107" y="44" width="64" height="20" fill="#dae9fb"/>
 <rect x="225" y="44" width="112" height="20" fill="#fff"/>
 <path id="track" stroke="#22826a" stroke-width="12" d="M226 54H259"/>
 <path id="slider" d="M350 54V24H259V42"/><path id="arrow" fill="#244d76" d="M254 36L259 43L264 36Z"/>
 <circle cx="66" cy="54" r="18"/><circle cx="272" cy="112" r="18"/>
 <circle cx="208" cy="54" r="2.5" fill="#244d76"/><circle cx="364" cy="54" r="2.5" fill="#244d76"/></g>
 <g text-anchor="middle" font-size="16" fill="#193c60"><text x="66" y="60">A</text><text x="272" y="118">V</text><text x="139" y="33">R₀ = 30 Ω</text><text x="280" y="86" id="rlabel">R = 30 Ω</text><text x="151" y="140">+</text><text x="231" y="140">−</text><text x="150" y="110">24 V</text></g></svg>
 ${graded?`<label for="r">拖动滑片，观察两表示数</label><input id="r" type="range" min="0" max="100" value="30" oninput="measure(this.value)">
 <div class="readings"><b id="amps"></b><b id="volts"></b><b id="watts"></b></div><p id="limit"></p>`:'图示为第 1 问的滑片位置'}</figure>`;
}
function measure(r){
 r=Number(r);
 const i=24/(30+r),u=i*r,x=226+1.1*r;
 const el=id=>document.getElementById(id);
 el('slider').setAttribute('d',`M350 54V24H${x}V42`);
 el('arrow').setAttribute('transform',`translate(${x-259} 0)`);
 el('track').setAttribute('d','M226 54H'+x);
 el('rlabel').textContent='R = '+r+' Ω';
 el('amps').textContent='电流 '+i.toFixed(3)+' A';
 el('volts').textContent='电压 '+u.toFixed(2)+' V';
 el('watts').textContent='变阻器 '+(u*i).toFixed(2)+' W';
 el('limit').className=i>0.6||u>15?'wrong':'right';
 el('limit').textContent=i>0.6?'电流超过 0.6 A，需增大接入阻值。':u>15?'电压超过 15 V，需减小接入阻值。':'两表均在量程内。试试 10 Ω 和 50 Ω 两个位置。';
}
function card(q,k){
 const scores=q.fields.map(([label,key,unit,points],j)=>{
   const i=2*k+j;
   if(!graded)return `<label>${label} · ${points} 分<span class="entrybox"><input required type="number" step="any" min="0" inputmode="decimal" aria-label="${label}" oninput="answers[${i}]=this.value">${unit}</span></label>`;
   return `<div class="point ${correct(i)?'':'miss'}"><small>${label} · ${earned(i)}/${points} 分</small>
   <b class="${correct(i)?'right':'wrong'}">作答　${Number(answers[i])} ${unit}</b>
   ${correct(i)?'':'<b class="right">正确　'+key+' '+unit+'</b>'}</div>`;
 }).join('');
 const title=`第 ${k+1} 问　${q.title}`;
 const body=`<p>${q.prompt}</p><div class="points">${scores}</div>`;
 if(!graded)return `<section class="case"><h2>${title} · ${total(k)} 分</h2>${body}</section>`;
 const missed=sum(k)<total(k);
 const hints=q.hints.filter((_,j)=>!correct(2*k+j));
 return `<section class="case"><details id="q${k}" ${missed?'open':''}>
 <summary><span class="${missed?'wrong':'right'}">${sum(k)}/${total(k)} 分</span>${title}</summary>${body}
 ${missed?'<div class="note"><b>失分提示</b><p>'+hints.join('</p><p>')+'</p></div>':''}
 <b>分步解析</b><ol>${q.steps.map(s=>'<li>'+s+'</li>').join('')}</ol>
 </details></section>`;
}
function resetCase(){
 graded=false;example=false;answers=[];comment='';view=0;draw();window.scrollTo(0,0);
}
function draw(){
 document.querySelector('nav').innerHTML=roles.map((r,i)=>`<button aria-pressed="${view===i}" onclick="view=${i};draw()">${r}</button>`).join('');
 const score=questions.reduce((s,q,k)=>s+sum(k),0);
 const links=questions.map((q,k)=>`<a href="#q${k}" class="jump" onclick="document.getElementById('q${k}').open=true">${k+1}. ${q.title}<b class="${sum(k)===total(k)?'right':'wrong'}">${sum(k)}/${total(k)} 分</b></a>`).join('');
 const feedback=view===1?`<textarea maxlength="250" rows="4" aria-label="教师评价"></textarea><button class="primary" onclick="comment=document.querySelector('textarea').value.trim();view=0;draw()">保存并查看学生端</button>`:'<p id="comment"></p>';
 const summary=graded?`<div class="row"><strong>${score} / 10 分</strong><small>按 8 个空分别给分</small></div>${links}
 <hr><h2>教师评价</h2>${feedback}<hr><button class="primary" onclick="resetCase()">自己做一遍</button>`:
 '<p>共 4 问，满分 10 分。按所给单位填写数值，提交后可查看逐步解析。</p>';
 const stem=`<section><h2>实验条件</h2><p>电源电压恒为 24 V，定值电阻 R₀ 为 30 Ω，滑动变阻器 R 标有“100 Ω　1 A”。电流表量程为 0～0.6 A，电压表量程为 0～15 V。两表均视为理想电表，忽略导线电阻。</p>${diagram()}</section>`;
 const body=graded||view===0?questions.map(card).join(''):'<section class="case">学生尚未提交。切换至学生端可继续填写答案。</section>';
 screenBox.innerHTML=`<div class="row"><div><small>九年级物理　/　${['我的作业','作业批改','孩子的学习记录'][view]}</small><h1>动态电路 · 滑片能移到哪里？</h1></div><span class="tag">${example?'示例答卷 · 已批改':graded?'已批改':'自主作答'}</span></div>
 <div class="grid"><form id="work">${stem}${body}${!graded&&view===0?'<button class="primary case">提交并查看判卷</button>':''}</form>
 <aside><h2>${graded?'分项得分':'答题说明'}</h2>${summary}${example?'':'<p style="margin-top:12px"><a href="index.html">恢复示例答卷</a></p>'}</aside></div>`;
 if(graded)measure(30);
 if(document.querySelector('textarea'))document.querySelector('textarea').value=comment;
 if(document.querySelector('#comment'))document.querySelector('#comment').textContent=comment||'暂无评语，可切换到教师端添加。';
 document.querySelectorAll('#work input[type=number]').forEach((input,i)=>input.value=answers[i]??'');
 document.querySelector('#work').onsubmit=e=>{
   e.preventDefault();
   if(graded||view!==0)return;
   graded=true;draw();window.scrollTo(0,0);
 };
}
draw();
