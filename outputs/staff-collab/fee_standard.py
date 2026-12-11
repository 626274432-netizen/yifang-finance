"""一方提供的收费表；档位上限为万元，标准价为元。"""
import json
from pathlib import Path

from intake_store import require

BANDS = json.loads((Path(__file__).parent/'suite'/'contract-bands.json').read_text())
REVISION = '统一收费表（12月提供）'
EXTRAS = {
    '公司注册登记': (500,500,'次','营业执照注册、税务登记、银行开户'),
    '股权转让变更': (1000,3000,'次','不含清算报告及印花税'),
    '营业执照相关内容变更': (500,500,'次','公司名称、注册地址、增减资、营业范围变更'),
    '工商年度公示': (0,0,'次','每年度免费，不含相关审计报告'),
    '个体工商户无业务注销': (300,300,'次',''),
    '个体工商户有业务注销': (800,800,'次',''),
    '小规模无业务注销': (800,800,'次',''),
    '小规模有业务注销': (1500,1500,'次',''),
    '一般纳税人简易注销': (1500,1500,'次',''),
    '一般纳税人一般注销': (2000,2000,'次','煤炭公司除外'),
    '出纳业务': (100,100,'月','银行转账、银行对账；年费 1200 元'),
}


def extra_fees(lines, to_cents):
    require(isinstance(lines,list) and len(lines)<=len(EXTRAS),'附加服务明细无效')
    total=0
    descriptions=[]
    seen=set()
    for row in lines:
        require(isinstance(row,dict) and isinstance(row.get('name'),str),'请选择收费项目')
        name=row['name']
        require(name in EXTRAS and name not in seen,'收费项目无效或重复')
        seen.add(name)
        low,high,unit,_=EXTRAS[name]
        qty=row.get('qty')
        require(type(qty) is int and 1<=qty<=999 and (unit!='月' or qty==1),'请核对本期计费数量，月费每月仅计一次')
        price=to_cents(row.get('price'))
        require(low*100<=price<=high*100,'单价超出收费表约定范围')
        total+=qty*price
        descriptions.append(f'{name} {price/100:.2f}元/{unit} × {qty}')
    return total,'、'.join(descriptions)
