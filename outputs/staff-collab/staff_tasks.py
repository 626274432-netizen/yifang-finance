def employee_tasks(server, who):
    store=server.store
    staff=server.cfg['staff'][who]
    units=store.permitted_units(who)
    tasks=[]
    def add(kind,key,label,unit='',period='',**extra):
        tasks.append(dict(kind=kind,key=key,label=label,unit=unit,period=period,**extra))
    notes=store.manual.list(who)
    linked={m['doc'] for m in notes if m['doc']}
    archived={(d['room'],d['unit'],d['period'],d['itemLabel']) for d in store.list(who)
              if d['status']=='已归档' and d['itemLabel'] and d['id'] not in linked} if notes else set()
    for m in notes:
        review=staff.get('canReview') and m['actor']!=who
        if m['status']=='待确认' and review:
            add('manual',m['id'],'确认手填资料 · '+m['name'],period=m['period'],room=m['room'])
        if m['status']=='待补原件':
            ready=m['item'] and (m['room'],m['unit'],m['period'],m['itemLabel']) in archived
            if ready and review:
                add('manual',m['id'],'关联已归档原件 · '+m['name'],m['unit'],m['period'],room=m['room'])
            elif not ready and m['actor']==who and staff.get('canUpload'):
                add('manual',m['id'],'补交原件 · '+m['name'],m['unit'],m['period'],room=m['room'])
    from contextlib import closing
    with closing(store.connect()) as db:
        for seal in db.execute('SELECT id,unit,name,code FROM seal_asset WHERE pending=?',(who,)):
            if seal['unit'] in units:
                add('seal',seal['id'],'接收印鉴 · '+seal['name']+' · '+seal['code'],seal['unit'])
        if staff.get('canReview'):
            for doc in db.execute("SELECT * FROM documents WHERE status='待确认' ORDER BY received"):
                if store.allowed(doc,who):
                    add('doc',doc['id'],'确认资料归属 · '+doc['name'],period=doc['period'],room=doc['room'])
        for m in db.execute('SELECT * FROM service_month WHERE owner=? OR reviewer=? ORDER BY due',(who,who)):
            if m['unit'] not in units:continue
            role='reviewer' if m['stage']=='待复核' else 'owner'
            if m[role]==who and m['stage'] not in ('已签收','已交付','待交付') and (role!='reviewer' or staff.get('canSupervise')):
                add('month',m['unit'],'月度'+({'待办理':'办理','待复核':'复核','待申报':'登记申报回执'}.get(m['stage'],m['stage'])),m['unit'],m['period'],due=m['due'])
        if staff.get('canSupervise'):
            for m in db.execute("SELECT unit,period,reviewer,due FROM service_month WHERE stage='待复核'"):
                if m['unit'] in units and not server.cfg['staff'].get(m['reviewer'],{}).get('canSupervise'):
                    add('month',m['unit'],'改派月度账务复核人',m['unit'],m['period'],due=m['due'])
        for m in db.execute("""SELECT m.*,f.follow_due,r.state,r.maker,r.id AS report_id
                FROM service_month m JOIN filing_record f USING(unit,period) LEFT JOIN monthly_report r ON r.id=(
                SELECT id FROM monthly_report WHERE unit=m.unit AND period=m.period ORDER BY edition DESC LIMIT 1)"""):
            if m['unit'] not in units:continue
            state=m['state']
            label=''
            if staff.get('role')=='主办会计' and (not state and m['stage']=='待交付' or state=='已退回' or state=='草稿' and m['maker']==who):label='编制财务成果月报' if state!='已退回' else '补齐退回的月报'
            if state=='待审核' and staff.get('canSupervise') and m['maker']!=who:label='审核财务成果月报'
            if state=='已通过' and m['owner']==who:label='通过企微交付已审核月报'
            if label:add('report',m['report_id'],label,m['unit'],m['period'],due=m['follow_due'])
        for bill in db.execute("SELECT b.id,b.period,c.unit,c.code FROM service_bill b JOIN service_contract c ON c.id=b.contract WHERE b.status='待核定' AND b.maker=?",(who,)):
            if bill['unit'] in units:add('bill',bill['id'],'按合同核定收费 · '+bill['code'],bill['unit'],bill['period'])
        if staff.get('canSupervise'):
            for b in db.execute("""SELECT b.id,b.period,c.unit,c.code FROM service_bill b JOIN service_contract c ON c.id=b.contract
                                  WHERE status='待复核' AND maker!=? ORDER BY due""",(who,)):
                if b['unit'] in units:add('bill',b['id'],'复核收费账单 · '+b['code'],b['unit'],b['period'])
            for r in server.changes.list(who):
                if r['status']=='待复核' and r['maker']!=who:
                    add('change',r['id'],'复核'+r['kind']+'更正 · '+r['details']['name'],r['source_unit'],target=r['target_unit'])
        for r in db.execute("SELECT * FROM invoice_jobs WHERE status!='已签收' ORDER BY rowid"):
            if not server.invoices.visible(r,who):continue
            reviewer=r['status'] in ('待核对','办理中') and staff.get('canReview') and r['owner']==who
            helper=r['status']=='待补资料' and staff.get('canUpload') and (r['creator']==who or not server.cfg['staff'].get(r['creator'],{}).get('canUpload'))
            finish=r['status'] in ('待交付','已发送待签收') and who in (r['creator'],r['owner']) and (staff.get('canReview') or staff.get('canUpload'))
            if reviewer or helper or finish:
                add('invoice',r['id'],'开票'+r['status']+' · '+r['buyer'],r['unit'])
        from datetime import datetime
        from fee_ledger import CHINA
        from operations import collection_open, STEPS
        today=datetime.now(CHINA).date()
        for r in db.execute('SELECT * FROM field_job WHERE owner=? ORDER BY due',(who,)):
            if r['unit'] in units and r['stage']<len(STEPS):
                add('field',r['id'],r['kind']+' · '+STEPS[r['stage']],r['unit'],due=r['due'])
        if staff.get('canSupervise') and not staff.get('canApprove') and today.day>=25:
            period=today.strftime('%Y-%m')
            for unit in sorted(units):
                if not db.execute('SELECT 1 FROM requirements WHERE unit=? AND period=?',(unit,period)).fetchone():
                    add('setlist',unit,'设置本期收票清单',unit,period)
        for r in db.execute('SELECT * FROM requirements r WHERE owner=? AND NOT EXISTS(SELECT 1 FROM coverage WHERE item=r.id) ORDER BY period,unit,id',(who,)):
            if r['unit'] in units and collection_open(r['period'],today):
                add('collect',r['id'],'收票跟进 · '+r['label'],r['unit'],r['period'])
        for c in server.fees.ledger(who)['contracts']:
            state=c['flow']['status']
            if (state=='待总经理审批' and staff.get('canApprove')) or (state in ('待签署','待补签署原件') and staff.get('role')=='主管会计') or (state in ('已退回','待补拟签稿') and who==c['actor']):
                add('contract',c['id'],state+' · '+c['code'],c['unit'])
            for b in c['bills']:
                if staff.get('canSupervise') and (b['upcoming'] or b['overdue']) and not any(
                        n['due']==b['due'] and n['unpaid']==b['unpaid'] and n['phase']==('逾期' if b['overdue'] else '到期') for n in b['notices']):
                    add('notice',b['id'],('缴费到期提醒' if b['upcoming'] else '逾期催缴')+' · 余款 %.2f 元'%(b['unpaid']/100),c['unit'],b['period'],due=b['due'])
                for req in b['requests']:
                    if req['status']=='待总经理审批' and staff.get('canApprove'):
                        add('adjust',req['id'],'审批'+req['kind']+' · '+c['code'],c['unit'],b['period'])
    for risk in server.risk.board(who,summary=True)['risks']:
        status=risk['status']
        if status=='待人工核对' and (staff.get('canReview') or staff.get('canUpload')) or status=='待独立复核' and risk['first_actor']!=who and staff.get('canSupervise'):
            add('control',risk['id'],risk['kind']+'风险 · '+status,risk['unit'],risk['period'])
    for j in server.special.board(who)['jobs']:
        if j['assignee']==who and j['next']!='已签收':
            from specialty import TYPES
            add('special',j['id'],TYPES[j['kind']]['name']+' · '+j['next'],j['unit'],j['period'],due=j['due'])
    for p in server.policy.list(who):
        if p['status']=='待落实' and p['owner']==who or p['status']=='待独立复核' and who!=p['maker'] and staff.get('canSupervise'):
            add('policy',p['id'],p['name']+' · '+p['status'],p['unit'])
    return tasks
