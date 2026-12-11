"""对照一方提供的收费图，逐档测试上限及下一分钱。"""
from contextlib import closing
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
import sys
import tempfile
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from fee_ledger import FeeLedger, PendingRate
from intake_store import Store, DEMO
from fee_standard import EXTRAS, REVISION

expected={
    '个体工商户（开票申报）':[(0,1200),(100,2400),(200,3000),(300,3600),(400,4200),(None,5000)],
    '代理记账（小规模纳税人）':[(0,2400),(50,6000),(200,7200),(300,8400),(400,9600),(500,12000)],
    '代理记账（一般纳税人）':[(0,3600),(50,12000),(100,14400),(300,16800),(500,18000),(1000,24000),(2000,36000),(3000,42000)]}
with tempfile.TemporaryDirectory() as temp:
    store=Store(Path(temp),DEMO,None)
    fees=FeeLedger(store)
    with closing(store.connect()) as db,db:
        contract={'id':1,'signed_from':'2026-01-01','template':'标准计费','discount':10000,'zero_fee':8800}
        inputs={'activity':'有经营业务','period':'2026-12','months':'12','monthReason':'整年计价测试'}
        def quote(amount,**values):
            return fees.quote(db,contract,dict(inputs,sales=str(amount),**values))[0]
        checks=0
        for category,items in expected.items():
            contract['category']=category
            for i,(limit,annual) in enumerate(items):
                lower=0 if i==0 else Decimal(items[i-1][0]*10000)+Decimal('.01')
                assert quote(lower)==annual*100
                if limit is not None:assert quote(limit*10000)==annual*100
                checks+=1
        # 没有修订版标记的原合同沿旧口径执行。
        assert quote(0,unbilled='1500000')==360000
        try: quote(31000000)
        except ValueError as e:assert not isinstance(e,PendingRate)
        else:raise AssertionError('原合同不能被改动')
        db.execute("INSERT INTO service_contract VALUES(1,'a','QA-only','2026-01-01','标准计费',?,8800,0,10000,'按月后付',0,'',0,'lin','2026-01-01')",(category,))
        db.execute('INSERT INTO contract_tariff VALUES(1,?)',(REVISION,))
        assert quote(500000,unbilled='0.01')==1440000
        for sales,unbilled in [(0,'1'),(31000000,'0'),(35000000,'0.01')]:
            try:quote(sales,unbilled=unbilled)
            except PendingRate:pass
            else:raise AssertionError('应先核定')
        assert quote(35000000)==4500000
        for name,(low,high,unit,note) in EXTRAS.items():
            for value in (low,high):
                assert quote(0,extras=[dict(name=name,price=str(value),qty=1)])==(3600+value)*100
            try:quote(0,extras=[dict(name=name,price=str(high+1),qty=1)])
            except ValueError:pass
            else:raise AssertionError('超范围价格被接受')
        print('通过',checks,'个基础档位、精确边界、全部附加项目报价及原合同兼容。')
