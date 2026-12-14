"""Read-only cross-module history for the units visible to an employee."""
from contextlib import closing

from intake_store import require, visible_units

# Each query returns the same columns. Source row IDs break ties when several
# staff actions have the same timestamp. No client input is used to build SQL.
SOURCES = {
    '印鉴': "SELECT s.unit,NULL,e.at,e.actor,s.name||' · '||s.code,e.action,e.id FROM seal_event e JOIN seal_asset s ON s.id=e.seal",
    '财务成果月报': "SELECT r.unit,NULL,e.at,e.actor,r.period||' · 月报 V'||r.edition,e.action,e.id FROM report_event e JOIN monthly_report r ON r.id=e.report",
    '手动收件': "SELECT m.unit,m.room,e.at,e.actor,m.name,e.action,e.rowid FROM manual_event e JOIN manual_intake m ON e.record=m.id WHERE m.unit IS NOT NULL",
    '资料交接': "SELECT d.unit,d.room,e.at,e.actor,d.name,e.action,e.rowid FROM events e JOIN documents d ON e.doc=d.id WHERE d.unit IS NOT NULL",
    '受托开票': "SELECT j.unit,j.room,e.at,e.actor,j.buyer,e.action,e.rowid FROM invoice_events e JOIN invoice_jobs j ON j.id=e.job",
    '申报与交付': "SELECT unit,NULL,at,actor,period,action,rowid FROM service_month_event",
    '工商工单': "SELECT j.unit,NULL,e.at,e.actor,j.kind||' · '||j.subject,e.action,e.id FROM operation_event e JOIN field_job j ON j.id=e.target WHERE e.category='工商'",
    '合同审批': "SELECT c.unit,NULL,e.at,e.actor,c.code,e.action,e.id FROM operation_event e JOIN service_contract c ON c.id=e.target WHERE e.category='合同'",
    '费用审批': "SELECT c.unit,NULL,e.at,e.actor,c.code,r.kind||' · '||e.action,e.id FROM operation_event e JOIN fee_request r ON r.id=e.target JOIN service_bill b ON b.id=r.bill JOIN service_contract c ON c.id=b.contract WHERE e.category='费用'",
    '起草账单': "SELECT c.unit,NULL,b.created,b.maker,c.code,b.period||' · 起草账单',b.id FROM service_bill b JOIN service_contract c ON c.id=b.contract",
    '复核账单': "SELECT c.unit,NULL,b.reviewed,b.reviewer,c.code,b.period||' · '||b.status,b.id FROM service_bill b JOIN service_contract c ON c.id=b.contract WHERE b.reviewed IS NOT NULL",
    '确认到账': "SELECT c.unit,NULL,p.at,p.actor,c.code,'确认到账 · '||p.ref,p.id FROM service_payment p JOIN service_contract c ON c.id=p.contract",
    '缴费提醒': "SELECT c.unit,NULL,n.at,n.actor,c.code,n.phase||'缴费通知',n.id FROM bill_notice n JOIN service_bill b ON b.id=n.bill JOIN service_contract c ON c.id=b.contract",
    '四流与暂估': "SELECT c.unit,NULL,e.at,e.actor,c.title,'登记依据版本 '||e.version,e.rowid FROM control_entry_version e JOIN control_entry c ON c.id=e.entry",
    '风险复核': "SELECT r.unit,NULL,e.at,e.actor,r.kind,e.action,e.id FROM control_event e JOIN control_risk r ON r.id=e.risk",
    '财税政策': "SELECT p.unit,NULL,e.at,e.actor,p.name,e.action,e.id FROM policy_event e JOIN policy_task p ON p.id=e.task",
    '专项服务': "SELECT j.unit,NULL,e.at,e.actor,j.period,e.action,e.id FROM special_log e JOIN special_job j ON j.id=e.job",
}


def history(store, who, unit='', page='1'):
    permitted = sorted(store.permitted_units(who))
    require(not unit or unit in permitted, '该单位不在授权范围')
    require(page.isascii() and page.isdigit() and 0 < int(page) < 100000, '页码无效')
    units = [unit] if unit else permitted
    size, offset = 40, (int(page)-1)*40
    parts, params = [], []
    for category, query in SOURCES.items():
        parts.append('SELECT ?,* FROM ('+query+')')
        params.append(category)
    placeholders = ','.join('?' for _ in units) or 'NULL'
    rooms = []
    for room in store.cfg['staff'][who]['groups']:
        for u in visible_units(store.cfg,who,room):
            if u in units:
                rooms.append('(room=? AND unit=?)')
                params.extend((room,u))
    room_filter = ' OR '.join(['room IS NULL',*rooms])
    sql = ('WITH audit(category,unit,room,at,actor,subject,action,seq) AS ('+' UNION ALL '.join(parts)+') '
           'SELECT * FROM audit WHERE ('+room_filter+') AND unit IN ('+placeholders+') '
           'ORDER BY at DESC, category, seq DESC LIMIT ? OFFSET ?')
    with closing(store.connect()) as db:
        rows = db.execute(sql, [*params,*units,size+1,offset]).fetchall()
    return {'page': int(page), 'more': len(rows)>size,
            'rows':[dict(unit=r['unit'],at=r['at'],name=store.person(r['actor']),subject=r['subject'],action=r['action'],category=r['category']) for r in rows[:size]]}
