'use strict';
// GitHub Pages has no shared staff database. The exercise only handles invented
// data in one browser tab and never asks the visitor for a real attachment.
const trial=(()=>{
  const key='yifang-finance:manual-trial:v1';
  const empty=()=>({list:[],docs:[],contracts:[],handoffs:[],period:'2026-12'});
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const el=id=>document.getElementById(id);
  const show=ManualIntake.show;
  const now=()=>new Date().toISOString();
  const timestamp=value=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
  const room='qa-shared',rooms={[room]:{name:'测试群',units:['a','b']}};
  const items=period=>[['a','销售发票'],['a','基本户对账单'],['a','采购合同'],['b','服务合同'],['b','银行回单']].map(([unit,label],i)=>({id:i+1,period,unit,label}));
  const canWork=['home','docs','contracts','approvals','monthly','logs'];
  let state=empty(),view,volatile=false;
  try{
    const prior=sessionStorage.getItem(key);
    if(prior)state={...state,...JSON.parse(prior)};
  }catch{volatile=true}
  function notice(msg){
    const bar=el('trialNotice');bar.hidden=!msg;bar.textContent=msg;
  }
  function update(patch,msg){
    const next={...state,...patch};
    try{sessionStorage.setItem(key,JSON.stringify(next));volatile=false}
    catch{volatile=true}
    state=next;
    render(view);notice((msg||'')+(volatile?' 浏览器存储不可用，刷新后操作将丢失。':''));
    window.scrollTo(0,0);
  }
  el('trialHelp').onclick=()=>show('试用指引',
    '<p class="manual-tip">一人即可演练，请始终在同一个标签页操作。用上方岗位选择框或步骤按钮切换身份。只填虚构内容。</p>'+
    '<h3>先在同群的两家单位之间核对一份合同</h3><ol>'+
    '<li>辅助会计点「手动录入资料」和「填入虚构示例」，保存后交主办确认。</li>'+
    '<li>主办会计点「确认归属」，选「青禾商贸有限公司」和「采购合同」。主管此时应看到两家合计仍缺 5 项。</li>'+
    '<li>辅助会计到「资料交接」点「补交原件」，提交虚构样张。主办会计核对样张归属，选择相同单位和项目归档，再关联手填记录。</li>'+
    '<li>主管回到工作概况，两家合计应缺 4 项。到「办理记录」查看是谁在何时操作。</li></ol>'+
    '<p>上面数字按空白演练、全部单位计算。需要从头开始可点「重置演练」。</p>'+
    '<h3>再试合同和阶段性交接</h3><p>试填一份合同，模拟补件后，切换总经理审批和主管签署。阶段性交接可登记纸质材料，月报仍需单独审核。</p>'+
    '<div class="actions">'+jump('lin','docs','试填资料','')+jump('lin','contracts','试填合同','')+jump('lin','monthly','登记交接','')+'</div>');
  el('manualDialog').addEventListener('click',e=>{if(e.target.closest('a'))ManualIntake.close()});
  el('reset').onclick=()=>show('重置本次演练','<p>将清除当前标签页的模拟收件、合同和交接记录。不会影响其他员工、工作台原始记录或企微。</p>',
    '<small>重置后将回到两家单位共五项待收的状态。</small>','确认重置',()=>update(empty(),'演练已重置。'));
  const actor=()=>view.roles[view.role].split(' · ')[0];
  const event=action=>({at:now(),actorName:actor(),action});
  const within=r=>!view.unit||!r.unit||r.unit===view.unit;
  const monthly=r=>within(r)&&r.period===state.period;
  const named=r=>view.units[r.unit]||'待确认单位';
  const jump=(role,page,title,unit=view.unit)=>'<a class="quick-link" href="#'+[role,unit,page].join('/')+'">'+esc(title)+'</a>';
  const month=()=>'<label class="month-label">服务月份<input type="month" id="trialPeriod" value="'+esc(state.period)+'" required></label>';
  function steps(){
    return '<div class="steps" aria-label="资料试用步骤">'+[['lin','docs','1  辅助录入'],['chen','docs','2  主办核对'],['zhou','home','3  主管查缺件']].map(([role,page,label])=>
      '<a '+(view.role===role&&view.page===page?'class="current" aria-current="step"':'')+' href="#'+[role,view.unit,page].join('/')+'">'+label+'</a>').join('')+'</div>';
  }
  function sampleDetail(r){
    return '<p class="manual-tip">'+esc(named(r)+' · '+r.period+' · '+r.name)+'</p>';
  }
  function makeFile(note){
    const labels=items(state.period);
    const choices=labels.filter(i=>within(i)&&(!note||(note.unit===i.unit&&(!note.item||note.item===i.id))));
    const list=choices.map(i=>'<option value="'+i.id+'">'+esc(view.units[i.unit]+' · '+i.label)+'</option>').join('');
    show('补交虚构样张',note?sampleDetail(note):'<p>本页只支持内置虚构样张，无需上传真实文件。</p>',
      '<label>本期演练样张<select name="sample" required>'+list+(note&&!note.item?'<option value="0">本条补充资料</option>':'')+'</select></label>'+
      '<small>提交后请切换至主办会计，在原件台账核对单位和应交项目。</small>','提交虚构样张',p=>{
        const i=labels.find(i=>i.id===Number(p.sample));
        const hint=i?.unit||note?.unit, title=i?.label||note?.name;
        if(!hint||!title)throw Error('请先选择演练样张。');
        const filename='演练-'+view.units[hint].slice(0,4)+'-'+title+'.pdf';
        if(state.docs.some(d=>d.period===state.period&&d.name===filename))throw Error('本月已提交该样张，请在原件台账核对。');
        const d={id:crypto.randomUUID(),name:filename,room,period:state.period,hint,label:title,status:'待确认',received:now(),events:[event('提交虚构样张')]};
        update({docs:[d,...state.docs]},'虚构样张已登记，请切换到主办会计核对归属。');
      });
  }
  function archive(d){
    const form=show('核对虚构样张','<p class="manual-tip">'+esc(d.name)+'<br>发现抬头　'+esc(view.units[d.hint])+'</p>',
      '<label>确认单位<select name="unit" required><option value="">请选择单位</option><option value="a">'+esc(view.units.a)+'</option><option value="b">'+esc(view.units.b)+'</option></select></label>'+
      '<label>应交项目<select name="project" required></select></label>',
      '确认并归档',p=>{
        if(p.unit!==d.hint)throw Error('与虚构样张抬头不符，请核对所属单位。');
        const project=items(d.period).find(i=>i.id===Number(p.project)&&i.unit===p.unit);
        if(project&&project.label!==d.label)throw Error('应交项目与样张不符，请核对。');
        const revised={...d,unit:p.unit,status:'已归档',itemLabel:project?.label||'',events:[...d.events,event('确认归档 · '+(project?.label||'补充资料'))]};
        update({docs:state.docs.map(x=>x===d?revised:x)},'虚构样张已归档。如有对应手填记录，请点击「关联已归档原件」。');
      });
    const refresh=()=>{
      form.elements.project.innerHTML='<option value="">请选择项目</option>'+items(d.period).filter(i=>i.unit===form.elements.unit.value).map(i=>'<option value="'+i.id+'">'+i.label+'</option>').join('')+'<option value="extra">补充资料（不抵扣缺件）</option>';
    };
    form.elements.unit.onchange=refresh;refresh();
  }
  function save(p){
    let docs=state.docs;
    if(p.action==='create'){
      if(view.role!=='lin')throw Error('请由辅助会计录入。');
      if(state.list.some(m=>m.requestId===p.requestId))return;
      const note={...p,id:crypto.randomUUID(),actor:view.role,amount:p.amount?Number(p.amount).toFixed(2):'',senderName:actor(),received:now(),status:'待确认',events:[event('手动登记，待确认归属')]};
      update({list:[note,...state.list],period:p.period},'已保存。点击「2 主办核对」，确认资料归属。');return;
    }
    const r=state.list.find(x=>x.id===p.id);
    if(!r)throw Error('未找到此记录。');
    const reviewer=['chen','zhou'].includes(view.role)&&view.role!==r.actor;
    let patch,action,msg;
    if(p.action==='confirm'&&reviewer&&r.status==='待确认'){
      const i=items(r.period).find(i=>i.id===p.item&&i.unit===p.unit);
      if(!['a','b'].includes(p.unit)||(p.item&&!i))throw Error('请核对归属单位和应交项目。');
      patch={unit:p.unit,company:view.units[p.unit],item:p.item,itemLabel:i?.label||'补充资料',confirmed_by:view.role,confirmed_at:now(),reviewName:actor(),status:'待补原件'};
      action='确认归属 · '+patch.company+' · '+patch.itemLabel;
      msg='已确认归属，仍待原件。可切到主管查看缺件，或回到辅助会计补交虚构样张。';
    }else if(p.action==='link'&&reviewer&&r.status==='待补原件'){
      const d=docs.find(d=>d.id===p.doc&&d.status==='已归档'&&d.room===r.room&&d.period===r.period&&d.unit===r.unit);
      if(!d||state.list.some(x=>x.doc===p.doc)||(r.item&&r.itemLabel!==(d.itemLabel||d.label)))throw Error('请核对原件的单位、月份和资料项目。');
      if(r.item&&!d.itemLabel)docs=docs.map(x=>x===d?{...x,itemLabel:r.itemLabel}:x);
      patch={doc:d.id,docName:d.name,status:'已补原件'};
      action='关联归档原件 · '+d.name;msg='已补原件。主管可在工作概况核对剩余缺件。';
    }else if(p.action==='void'&&(r.actor===view.role||['zhou','liu'].includes(view.role))&&['待确认','待补原件'].includes(r.status)){
      patch={status:'已作废',reason:p.reason};action='作废 · '+p.reason;msg='已作废，保留办理记录。';
    }else throw Error('请核对当前岗位和记录状态。');
    update({docs,list:state.list.map(x=>x===r?{...r,...patch,events:[...r.events,event(action)]}:x)},msg);
  }
  function documents(node){
    const helper=view.role==='lin',reviewer=['chen','zhou'].includes(view.role);
    const env={demo:true,testSamples:true,room,locked:true,unit:view.unit,groups:rooms,units:view.units,
      employee:view.role,canReview:reviewer,canUpload:helper,canSupervise:['zhou','liu'].includes(view.role),
      ...state,items:items(state.period),save,upload:makeFile};
    const docs=state.docs.filter(monthly);
    node.innerHTML='<div class="page-head"><div><p class="eyebrow">资料与交付</p><h1>资料交接</h1></div>'+month()+'</div>'+
      steps()+'<section class="trial-walk"><div><h2>测试群 · 两家服务单位</h2><p>'+
      (helper?'只有文字消息也可以先登记。没有现成资料时，可直接填入虚构示例。':reviewer?'先核对单位和项目。收到样张后确认归档，再关联手填记录。':'查看手填资料、原件及实际办理人。')+
      '</p></div>'+(helper?'<div class="actions"><button id="manualNew" class="primary">手动录入资料</button><button id="pickSample">选取虚构样张</button></div>':'')+'</section>'+
      '<section id="manualLedger" class="ledger"></section><section id="fileLedger"><h2>原件台账 · '+docs.length+' 份</h2>'+
      (docs.map((d,i)=>'<article class="card trial-record"><div class="file-head"><strong>'+esc(d.name)+'</strong><span class="label '+(!d.unit?'pending':'')+'">'+d.status+'</span></div><p>'+esc([named(d),d.itemLabel,d.events[0].actorName+' 提交',d.events[1]?.actorName?d.events[1].actorName+' 确认':''].filter(Boolean).join(' · '))+'</p>'+
      (!d.unit&&reviewer?'<button class="primary" data-archive="'+i+'">核对样张归属</button>':'')+'</article>').join('')||'<p class="muted">暂无样张。手填记录单独保留，不计为已交原件。</p>')+'</section>';
    if(helper){el('manualNew').onclick=()=>ManualIntake.create(env);el('pickSample').onclick=()=>makeFile()}
    ManualIntake.ledger(el('manualLedger'),env);
    for(const button of node.querySelectorAll('[data-archive]'))button.onclick=()=>archive(docs[Number(button.dataset.archive)]);
  }
  function home(node){
    const list=state.list.filter(monthly), checklist=items(state.period).filter(within);
    const file=i=>state.docs.find(d=>d.status==='已归档'&&d.unit===i.unit&&d.period===i.period&&d.itemLabel===i.label);
    const count=status=>list.filter(r=>r.status===status).length;
    const metric=(label,n)=>'<div class="metric"><span>'+label+'</span><strong>'+n+'</strong></div>';
    const scope=Object.entries(view.units).filter(([id])=>id&&(!view.unit||view.unit===id));
    const cards=scope.map(([id,name])=>{
      const group=checklist.filter(i=>i.unit===id),missing=group.filter(i=>!file(i)).length;
      return '<section><div class="unit-title"><h2>'+esc(name)+'</h2><span class="unit-status '+(missing?'missing':'')+'">'+(missing?'尚缺 '+missing+' 项':'已收齐')+'</span></div>'+
        group.map(i=>{
          const original=file(i);
          const notes=list.filter(r=>r.unit===id&&r.item===i.id&&r.status!=='已作废');
          return '<div class="trial-status"><div>'+i.label+
            (original?'<small>'+esc(original.events[0].actorName+' 提交 · '+original.events[1].actorName+' 归档')+'</small>':'')+
            notes.map(r=>'<small>'+esc(r.senderName+' 录入 · '+r.reviewName+' 确认 · '+r.status)+'</small>').join('')+
            '</div><span class="label '+(!original?'pending':'')+'">'+(original?'已收齐':'待补')+'</span></div>';
        }).join('')+'</section>';
    }).join('');
    const overview={lin:'登记群内消息、补交样张，跟进主办的核对结果。',chen:'逐项核对归属，确认应交项目，再关联已归档原件。',zhou:'查看两家单位各缺什么、由谁录入、由谁确认。',liu:'审批已补齐拟签稿的模拟合同，查看交接进度。'};
    node.innerHTML='<div class="page-head"><div><p class="eyebrow">工作区</p><h1>工作概况</h1></div>'+month()+'</div>'+
      '<section class="trial-walk"><div><h2>'+esc(view.roles[view.role])+'</h2><p>'+overview[view.role]+'</p></div>'+
      '<div class="actions">'+jump('lin','docs','开始资料演练')+jump(view.role,view.role==='liu'?'approvals':'contracts',view.role==='liu'?'查看待审合同':'试填合同')+'</div></section>'+
      '<div class="metrics">'+metric('手填待确认',count('待确认'))+metric('手填待补原件',count('待补原件'))+metric('尚缺应交项目',checklist.filter(i=>!file(i)).length)+'</div>'+
      '<div class="board-head trial-tasks"><h2>单位交接进度</h2>'+jump(view.role,'docs','查看资料交接')+'</div><div class="trial-list">'+cards+'</div>'+
      '<p class="muted">手填记录与原件分开统计。只有已归档且对应清单的原件才会减少缺件。</p>'+
      '<div class="actions">'+jump(view.role,'logs','查看办理记录')+jump('lin','monthly','试填阶段性交接')+'</div>';
  }
  function handoffs(node){
    const helper=view.role==='lin';
    const list=state.handoffs.filter(monthly);
    node.innerHTML='<div class="page-head"><h1>申报与交付</h1>'+month()+'</div>'+
      '<section class="trial-walk"><div><h2>阶段性资料交接</h2><p>模拟申报后由当月经办人登记。不会完成月报交付，也不会减少缺件。</p></div>'+
      (helper?'<button class="primary" id="handoff">手动登记交接</button>':jump('lin','monthly','切换经办人登记'))+'</section>'+
      '<section><h2>手动交接记录</h2>'+(list.map(r=>'<article class="card trial-record"><strong>'+esc(named(r)+' · '+r.name)+'</strong><p>'+esc([r.recipient,r.sent.replace('T',' '),r.materialPlace,r.evidence,r.explanation,r.events[0].actorName].join(' · '))+'</p></article>').join('')||'<p>本月暂无手动交接记录。</p>')+'</section>';
    if(helper)el('handoff').onclick=()=>{
      const form=show('手动登记阶段性交接','<p>仅用于虚构演练，实际经办人和发送凭据需在内部工作台登记。</p>',
        '<label>单位<select name="unit" required><option value="">请选择单位</option>'+Object.entries(view.units).filter(([id])=>id).map(([id,title])=>'<option value="'+id+'">'+esc(title)+'</option>').join('')+'</select></label>'+
        [['name','资料名称'],['materialPlace','原件位置或交接单编号'],['recipient','接收人'],['sent','实际交接时间（北京时间）'],['evidence','交接凭据'],['explanation','交接范围']].map(([k,t])=>'<label>'+t+'<input required name="'+k+'" maxlength="160" type="'+(k==='sent'?'datetime-local':'text')+'"></label>').join(''),
        '保存交接记录',p=>{
          if(Object.values(p).some(v=>!v))throw Error('请补齐交接信息。');
          if(new Date(p.sent+'+08:00')>new Date())throw Error('交接时间不能晚于现在。');
          update({handoffs:[{...p,period:state.period,events:[event('手动登记阶段性交接')]},...state.handoffs]},'已记录阶段性交接。');
        });
      form.elements.unit.value=view.unit;
    };
  }
  function logs(node){
    const events=[...state.list,...state.docs,...state.contracts,...state.handoffs].filter(within).flatMap(r=>r.events.map(e=>({...e,title:r.name||r.code,company:named(r)}))).sort((a,b)=>b.at.localeCompare(a.at));
    node.innerHTML='<div class="page-head"><h1>办理记录</h1></div><section><h2>本次演练 · '+events.length+' 条</h2>'+
      (events.map(e=>'<div class="todo-row"><div><strong>'+esc(e.title+' · '+e.action)+'</strong><small>'+esc([e.company,e.actorName,timestamp(e.at)].join(' · '))+'</small></div></div>').join('')||'<p>本次演练还没有记录。</p>'+jump('lin','docs','开始资料演练'))+'</section>';
  }
  function render(v){
    view=v;
    notice('');
    const {node,role,unit,page,units,roles,snapshot}=v;
    const interactive=canWork.includes(page);
    el('modeNote').textContent=interactive?(volatile?'浏览器存储不可用，刷新后记录将丢失。':'仅当前标签页保存。关闭后不保留，不连接企微。'):'当前页为只读示例。资料、合同与阶段性交接可操作。';
    if(page==='docs')documents(node);
    else if(page==='home')home(node);
    else if(page==='logs')logs(node);
    else if(page==='monthly')handoffs(node);
    else if(page==='contracts'||page==='approvals')contractTrial({node,role,unit,page,contracts:state.contracts,save:(contracts,msg)=>update({contracts},msg),show,esc,units,roles});
    else node.innerHTML='<div class="actions">'+jump('lin','docs','试用手动收件')+jump('lin','contracts','试填合同')+'</div>'+snapshot;
    if(interactive&&page!=='docs'){
      node.insertAdjacentHTML('beforeend','<details class="trial-example"><summary>查看原版页面示例（只读，独立于本次演练）</summary>'+snapshot.replace(/<h1>/g,'<h3>').replace(/<\/h1>/g,'</h3>')+'</details>');
    }
    const input=el('trialPeriod');
    if(input)input.onchange=()=>{
      if(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(input.value))update({period:input.value},'');
      else input.value=state.period;
    };
  }
  return {render};
})();
