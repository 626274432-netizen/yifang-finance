from datetime import date, timedelta

# 国办发明电〔2025〕7号、〔2026〕10号。额外年度可在正式配置 workCalendar 中补充。
CALENDARS = {
    '2026': {'off': ['01-01/01-03','02-15/02-23','04-04/04-06','05-01/05-05','06-19/06-21','09-25/09-27','10-01/10-07'],
             'on': ['01-04','02-14','02-28','05-09','09-20','10-10']},
    '2027': {'off': ['01-01/01-03','02-05/02-13','04-03/04-05','05-01/05-05','06-09/06-09','09-15/09-15','10-01/10-07'],
             'on': ['01-31','02-14','05-08','09-26','10-09']},
}


def followup_due(filed, overrides=None):
    day=date.fromisoformat(filed[:10])
    remaining=2
    exact=True
    while remaining:
        day+=timedelta(days=1)
        year=str(day.year)
        config=(overrides or {}).get(year,CALENDARS.get(year))
        working=day.weekday()<5
        if config is None:exact=False
        else:
            key=day.strftime('%m-%d')
            if key in config['on']:working=True
            elif any(a<=key<=b for a,b in (s.split('/') for s in config['off'])):working=False
        if working:remaining-=1
    return day.isoformat(),exact

