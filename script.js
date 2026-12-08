"use strict";

// Общая модель: целые сотые, проверка связей и атомарное сохранение.
const createBudgetModel = function(categories, priorities) {
  const KEY = 'viktor-budget-v2';
  const incomeCategories = [
    {name:'Основной доход',items:['Зарплата','Премии','Надбавки','Получил наследство от богатых родственников']},
    {name:'Дополнительный доход',items:['Подработка','Фриланс','Оказание услуг']},
    {name:'Пассивный доход',items:['Проценты по депозитам','Дивиденды','Купоны по облигациям','Прибыль от продажи акций','Сдача в аренду жилья','Сдача в аренду другой недвижимости']}
  ];
  const types = {expense:'Расход',income:'Доход',transfer:'Перевод между своими счетами',save:'Пополнение накоплений',withdraw:'Снятие накоплений',borrow:'Получение кредита или займа',repay:'Погашение основного долга',lend:'Выдача займа',collect:'Возврат выданного займа',buy:'Покупка инвестиций',sell:'Продажа инвестиций'};
  const transfers = ['transfer','save','withdraw'];
  const incoming = ['income','borrow','collect','sell'];
  const outgoing = ['expense','repay','lend','buy'];
  const divorceCategory = 'развод с женой';
  const isDivorce = op => op.type==='expense' && op.category===divorceCategory;
  const fail = (text, field) => { const error = new Error(text); error.field = field; throw error; };
  const int = (value) => { if (!Number.isSafeInteger(value)) fail('Сумма слишком велика для точного расчёта.'); return value; };
  const sum = (values) => values.reduce((a,b) => int(a+b),0);
  const money = (value) => Number.isSafeInteger(value) ? (value / 100).toLocaleString('ru-RU',{maximumFractionDigits:value%100 ? 2 : 0})+' ₸' : '—';
  const percent = (value) => value.toLocaleString('ru-RU',{maximumFractionDigits:2}) + '%';
  const date = (value = new Date()) => `${String(value.getFullYear()).padStart(4,'0')}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`;
  const validDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000') && date(new Date(value+'T12:00:00')) === value;
  const shift = (value, days) => { const d = new Date(value+'T12:00:00'); d.setDate(d.getDate()+days); return date(d); };
  const displayDate = (value) => value.split('-').reverse().join('.');
  const amount = (text, zero=false, signed=false) => {
    const value = String(text).trim().replace(/[\s\u00a0\u202f]/g,'');
    if (!(signed ? /^-?\d+$/ : /^\d+$/).test(value)) return null;
    const result = Number(value)*100;
    return Number.isSafeInteger(result) && (signed || (zero ? result>=0 : result>0)) ? result : null;
  };
  const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const timestamp = state => [...state.operations,...state.goals].reduce((latest,item)=>Math.max(latest,item.createdAt||0),Math.max(Date.now(),state.counterSince||0)) + 1;
  const empty = () => ({version:2,projectName:'Мой бюджет',participants:[{id:'viktor',name:'Виктор'}],currentParticipant:'viktor',counterSince:0,accounts:[{id:'general',name:'Общий',initial:0}],debts:[],assets:[],goals:[],operations:[]});
  const suggested = (category, subcategory) => priorities[category.name === 'Продукты и питание' && ['Кафе','Рестораны','Доставка еды'].includes(subcategory) ? 2 : category.priority];
  const budgetEntries = (ops) => ops.flatMap(op => {
    if (['income','expense'].includes(op.type)) return [op];
    if (op.type === 'sell' && op.cents > op.cost) return [{...op,type:'income',cents:op.cents-op.cost,category:'Пассивный доход',subcategory:'Прибыль от продажи акций'}];
    return [];
  });
  const stats = (ops) => {
    const entries=budgetEntries(ops);
    const income=sum(entries.filter(o=>o.type==='income').map(o=>o.cents));
    const expense=sum(entries.filter(o=>o.type==='expense').map(o=>o.cents));
    const profit=sum(ops.filter(o=>o.type==='sell').map(o=>Math.max(0,o.cents-o.cost)));
    const loss=sum(ops.filter(o=>o.type==='sell').map(o=>Math.max(0,o.cost-o.cents)));
    return {income,expense,profit,loss,result:int(income-expense),adjusted:int(income-expense-loss),rate:income ? (income-expense)/income*100 : null};
  };
  const inRange = (op,from,to) => (!from || op.date>=from) && (!to || op.date<=to);
  const flow = (ops,account='') => {
    const ins=[],outs=[];
    for (const op of ops) {
      if (op.division) {
        outs.push(sum(op.division.accounts.filter(row=>!account||row.id===account).map(row=>row.cents)));
        continue;
      }
      if (transfers.includes(op.type)) {
        if (account && op.account===account) outs.push(op.cents);
        if (account && op.to===account) ins.push(op.cents);
      } else if (!account || op.account===account) {
        if (incoming.includes(op.type)) ins.push(op.cents); else outs.push(op.cents);
      }
    }
    return {in:sum(ins),out:sum(outs)};
  };
  // Replaying by calendar date also validates backdated repayments and sales.
  const snapshot = (state, until='9999-12-31', exclusive=false) => {
    const accounts=Object.fromEntries(state.accounts.map(a=>[a.id,a.initial]));
    const debts=Object.fromEntries(state.debts.map(a=>[a.id,a.initial]));
    const assets=Object.fromEntries(state.assets.map(a=>[a.id,0]));
    const goals=Object.fromEntries(state.goals.map(a=>[a.id,0]));
    const reserved = id => sum(state.goals.filter(g=>g.account===id).map(g=>goals[g.id]));
    const allocations=state.goals.map(g=>({type:'allocation',date:g.startDate||'0001-01-01',createdAt:g.createdAt||0,goal:g.id,account:g.account,cents:g.initial}));
    const ordered=[...state.operations].reverse().concat(allocations).map((op,index)=>({op,index})).sort((a,b)=>a.op.date.localeCompare(b.op.date) || a.op.createdAt-b.op.createdAt || a.index-b.index);
    for (const {op} of ordered) {
      if (op.date>until || (exclusive && op.date===until)) continue;
      const g=op.goal && state.goals.find(g=>g.id===op.goal);
      if (op.division) {
        for (const [kind,balances] of [['accounts',accounts],['assets',assets],['goals',goals]]) {
          for (const row of op.division[kind]) {
            if (row.cents>Math.max(0,balances[row.id])) fail('Недостаточно средств для сохранённого списания 50%. Удалите или пересчитайте запись «развод с женой».');
            balances[row.id]=int(balances[row.id]-row.cents);
          }
        }
        for (const a of state.accounts) if (reserved(a.id)>Math.max(0,accounts[a.id])) fail('После списания недостаточно денег для целей.');
        continue;
      }
      if (op.type==='allocation') {
        if (op.cents>0 && int(reserved(op.account)+op.cents)>accounts[op.account]) fail('Недостаточно денег для начального распределения цели «'+g.name+'».','initial');
        goals[g.id]=op.cents;
        continue;
      }
      if (g && g.startDate && op.date<g.startDate) fail('Операция с целью не может быть раньше создания цели.','date');
      const label=op.subcategory||state.debts.find(d=>d.id===op.debt)?.name||state.assets.find(a=>a.id===op.asset)?.name||g?.name;
      const describe = `${types[op.type]}${label?' «'+label+'»':''} от ${displayDate(op.date)}, ${money(op.cents)}.`;
      if (['repay','collect'].includes(op.type) && debts[op.debt]<op.cents) fail('Погашение превышает остаток долга. '+describe,'amount');
      if (op.type==='sell' && assets[op.asset]<op.cost) fail('Себестоимость продажи превышает вложения. '+describe,'cost');
      if (g && op.type==='withdraw') {
        if (goals[g.id]<op.cents) fail('Снятие превышает накопления цели «'+g.name+'». '+describe,'amount');
        goals[g.id]=int(goals[g.id]-op.cents);
      }
      if (outgoing.includes(op.type) || transfers.includes(op.type)) {
        const after=int(accounts[op.account]-op.cents);
        if (reserved(op.account)>0 && after<reserved(op.account)) fail('Деньги закреплены за целями. Сначала снимите нужную сумму с цели. '+describe,'amount');
        accounts[op.account]=after;
      } else accounts[op.account]=int(accounts[op.account]+op.cents);
      if (transfers.includes(op.type)) accounts[op.to]=int(accounts[op.to]+op.cents);
      if (g && op.type==='save') goals[g.id]=int(goals[g.id]+op.cents);
      if (['borrow','lend'].includes(op.type)) debts[op.debt]=int(debts[op.debt]+op.cents);
      if (['repay','collect'].includes(op.type)) debts[op.debt]=int(debts[op.debt]-op.cents);
      if (op.type==='buy') assets[op.asset]=int(assets[op.asset]+op.cents);
      if (op.type==='sell') assets[op.asset]=int(assets[op.asset]-op.cost);
    }
    sum(Object.values(accounts)); sum(Object.values(debts)); sum(Object.values(assets)); sum(Object.values(goals));
    return {accounts,debts,assets,goals};
  };
  const divisionPlan = (state, day, createdAt=timestamp(state)) => {
    if (!validDate(day)) fail('Укажите корректную дату.','date');
    const before={...state,operations:state.operations.filter(op=>op.date<day || (op.date===day&&op.createdAt<createdAt)),goals:state.goals.map(g=>(g.startDate===day&&g.createdAt>=createdAt)?{...g,initial:0}:g)};
    const balances=snapshot(before,day);
    const existingGoals=state.goals.filter(g=>!g.startDate || g.startDate<day || (g.startDate===day&&g.createdAt<createdAt));
    const savings=new Set(existingGoals.map(g=>g.account));
    before.operations.filter(op=>op.date<=day).forEach(op=>{if(op.type==='save')savings.add(op.to);if(op.type==='withdraw')savings.add(op.account);});
    // The default general account and explicitly named general accounts are included once.
    state.accounts.forEach(a=>{if(a.id==='general'||a.name.trim().toLocaleLowerCase('ru-RU')==='общий')savings.add(a.id);});
    const half=value=>int(Math.min(Math.floor(Math.max(0,value)/100)*100,Math.round(Math.max(0,value)/200)*100));
    const division={accounts:state.accounts.filter(a=>savings.has(a.id)).map(a=>({id:a.id,cents:half(balances.accounts[a.id])})),assets:state.assets.map(a=>({id:a.id,cents:half(balances.assets[a.id])})),goals:[]};
    // Allocate rounding within each account so remaining goal reservations stay covered.
    for (const account of division.accounts) {
      let available=Math.max(0,balances.accounts[account.id]-account.cents);
      for (const g of existingGoals.filter(g=>g.account===account.id)) {
        const saved=balances.goals[g.id],remaining=Math.min(saved-half(saved),available);
        division.goals.push({id:g.id,cents:saved-remaining});available-=remaining;
      }
    }
    return {division,cents:sum([...division.accounts,...division.assets].map(row=>row.cents))};
  };
  const validate = (state) => {
    if (!state || state.version!==2 || !['accounts','debts','assets','goals','operations','participants'].every(k=>Array.isArray(state[k]))) fail('Неверный формат данных бюджета.');
    if (typeof state.projectName!=='string' || !state.projectName.trim() || state.projectName.length>80) fail('Название проекта: от 1 до 80 символов.','projectName');
    if (!state.participants.length || !state.participants.some(p=>p.id===state.currentParticipant)) fail('Выберите текущего участника.','currentParticipant');
    if (!Number.isSafeInteger(state.counterSince) || state.counterSince<0) fail('Повреждена точка отсчёта счётчиков.');
    if (state.resetPending!==undefined && typeof state.resetPending!=='boolean') fail('Повреждена отметка сброса.');
    const participantNames=new Set();
    for (const p of state.participants) {
      if (typeof p.name!=='string' || !p.name.trim() || p.name.trim().length>50) fail('Имя участника: от 1 до 50 символов.','name');
      const normalized=p.name.trim().toLocaleLowerCase('ru-RU');
      if (participantNames.has(normalized)) fail('Участник с таким именем уже есть.','name');
      participantNames.add(normalized);
    }
    const ids=new Set();
    for (const list of [state.accounts,state.debts,state.assets,state.goals,state.operations,state.participants]) for (const item of list) {
      if (!item || typeof item.id!=='string' || !item.id || ids.has(item.id)) fail('Повреждён идентификатор записи.');
      ids.add(item.id);
    }
    const has = (list,id) => state[list].some(item=>item.id===id);
    for (const a of [...state.accounts,...state.debts,...state.assets,...state.goals]) if (typeof a.name!=='string' || !a.name.trim()) fail('Укажите название.','name');
    if (!state.accounts.length) fail('Добавьте счёт.');
    for (const a of state.accounts) int(a.initial);
    for (const d of state.debts) if (!['owe','owed'].includes(d.direction) || !Number.isSafeInteger(d.initial) || d.initial<0) fail('Неверный начальный долг.','initial');
    for (const g of state.goals) {
      if (!has('accounts',g.account)) fail('Выберите счёт цели.','account');
      if (!Number.isSafeInteger(g.target) || g.target<=0) fail('Укажите положительную сумму цели.','target');
      if (!Number.isSafeInteger(g.initial) || g.initial<0) fail('Неверная сумма начальных накоплений.','initial');
      if (g.deadline && !validDate(g.deadline)) fail('Укажите корректный срок.','deadline');
      if (g.startDate && (!validDate(g.startDate) || !Number.isSafeInteger(g.createdAt))) fail('Повреждена дата создания цели.');
    }
    // A conservative bound keeps every aggregation exact, including historical periods.
    const gross=[...state.accounts.map(a=>Math.abs(a.initial)),...state.debts.map(d=>d.initial),...state.goals.map(g=>g.initial)];
    for (const op of state.operations) {
      if (!Object.hasOwn(types,op.type) || !Number.isSafeInteger(op.cents) || op.cents<=0) fail('Укажите положительную сумму с точностью до сотых.','amount');
      if (!validDate(op.date)) fail('Укажите корректную дату.','date');
      if (!Number.isSafeInteger(op.createdAt) || typeof op.comment!=='string') fail('Повреждены данные операции.');
      if (!has('accounts',op.account)) fail('Выберите счёт.','account');
      if (!has('participants',op.participant)) fail('Выберите участника.','participant');
      if (transfers.includes(op.type) && (!has('accounts',op.to) || op.to===op.account)) fail('Выберите другой счёт получения.','to');
      if (['income','expense'].includes(op.type)) {
        const cat=(op.type==='income'?incomeCategories:categories).find(c=>c.name===op.category);
        if (!cat) fail('Выберите категорию.','category');
        if (!cat.items.includes(op.subcategory)) fail('Выберите подкатегорию.','subcategory');
        if (op.type==='expense' && !priorities.includes(op.priority)) fail('Выберите приоритет.','priority');
      }
      if (isDivorce(op)!==Boolean(op.division)) fail('Для категории «развод с женой» нужен расчёт 50%.');
      if (op.division) {
        for (const kind of ['accounts','assets','goals']) {
          const rows=op.division[kind];
          if (!Array.isArray(rows) || new Set(rows.map(row=>row.id)).size!==rows.length) fail('Повреждён расчёт списания.');
          for (const row of rows) if (!has(kind,row.id)||!Number.isSafeInteger(row.cents)||row.cents<0) fail('Повреждён расчёт списания.');
        }
        if (sum([...op.division.accounts,...op.division.assets].map(row=>row.cents))!==op.cents) fail('Сумма не совпадает с расчётом списания.');
      }
      if (['borrow','repay','lend','collect'].includes(op.type)) {
        const debt=state.debts.find(d=>d.id===op.debt);
        if (!debt || debt.direction!==(['borrow','repay'].includes(op.type)?'owe':'owed')) fail('Выберите долг нужного направления.','debt');
      }
      if (['buy','sell'].includes(op.type) && !has('assets',op.asset)) fail('Выберите инвестицию.','asset');
      if (op.type==='sell' && (!Number.isSafeInteger(op.cost) || op.cost<=0)) fail('Укажите положительную себестоимость.','cost');
      if (op.goal) {
        const g=state.goals.find(g=>g.id===op.goal);
        if (!g || !['save','withdraw'].includes(op.type) || g.account!==(op.type==='save'?op.to:op.account)) fail('Накопительный счёт должен совпадать со счётом цели.','goal');
      }
      gross.push(op.cents,op.type==='sell'?op.cost:0);
    }
    sum(gross); snapshot(state);
    return state;
  };
  const commit = (storage,next) => { validate(next); storage.setItem(KEY,JSON.stringify(next)); return next; };
  const load = (storage) => {
    const current=storage.getItem(KEY);
    if (current!==null) {
      const state=JSON.parse(current);
      if (!state || typeof state!=='object') fail('Неверный формат данных бюджета.');
      if (state.participants===undefined) {
        const defaults=empty();
        state.participants=defaults.participants;state.currentParticipant=defaults.currentParticipant;
        state.projectName=defaults.projectName;state.counterSince=0;
        if (!Array.isArray(state.operations)) fail('Повреждён журнал.');
        state.operations=state.operations.map(op=>({...op,participant:'viktor'}));
        commit(storage,state);
      }
      return validate(state);
    }
    const state=empty(), legacy=storage.getItem('viktor-expenses-v1');
    if (legacy!==null) {
      const rows=JSON.parse(legacy);
      if (!Array.isArray(rows)) fail('Повреждено старое хранилище расходов.');
      state.operations=rows.map((r,i)=>({...r,id:`legacy-${i}`,type:'expense',account:'general',participant:'viktor',createdAt:rows.length-i}));
      commit(storage,state);
    }
    return validate(state);
  };
  const add = (state,op) => {
    const createdAt=timestamp(state),entry={participant:state.currentParticipant,...op,id:uid(),createdAt};
    if (isDivorce(entry)) Object.assign(entry,divisionPlan(state,entry.date,createdAt),{account:state.accounts.find(a=>a.id==='general')?.id||entry.account});
    if (isDivorce(entry)&&!entry.cents) fail('Нет положительного остатка для списания.','amount');
    return validate({...state,operations:[entry,...state.operations]});
  };
  const editAmount = (state,id,cents) => {
    if (!state.operations.some(op=>op.id===id)) fail('Запись не найдена.');
    if (isDivorce(state.operations.find(op=>op.id===id))) fail('Сумма определяется как 50%. Используйте «Пересчитать 50%».');
    if (!Number.isSafeInteger(cents) || cents<=0 || cents%100) fail('Введите положительную сумму в целых тенге.','amount');
    return validate({...state,operations:state.operations.map(op=>op.id===id?{...op,cents}:op)});
  };
  const recalculateDivision = (state,id) => {
    const original=state.operations.find(op=>op.id===id);
    if (!original||!isDivorce(original)) fail('Запись списания не найдена.');
    const plan=divisionPlan(state,original.date,original.createdAt);
    if (!plan.cents) fail('Нет положительного остатка для списания.');
    return validate({...state,operations:state.operations.map(op=>op.id===id?{...op,...plan}:op)});
  };
  const removeOperation = (state,id) => {
    if (!state.operations.some(op=>op.id===id)) fail('Запись не найдена.');
    return validate({...state,operations:state.operations.filter(op=>op.id!==id)});
  };
  const resetCounters = state => validate({...state,counterSince:timestamp(state)});
  const counters = state => { const ops=state.operations.filter(op=>op.createdAt>state.counterSince);return {count:ops.length,...stats(ops)}; };
  const resetAll = storage => {
    const next={...empty(),resetPending:true};
    commit(storage,next); // This durable marker prevents legacy data from being imported again.
    try { storage.removeItem('viktor-expenses-v1');delete next.resetPending;commit(storage,next);return next; }
    catch (error) { error.pendingState={...next,resetPending:true};throw error; }
  };
  const goalProgress = (g, saved, today=date()) => {
    const remaining=Math.max(0,g.target-saved), status=remaining===0?'Достигнута':g.deadline && g.deadline<today?'Срок прошёл':'Коплю';
    let monthly=null;
    if (g.deadline && g.deadline>=today) {
      const months=(Number(g.deadline.slice(0,4))-Number(today.slice(0,4)))*12+Number(g.deadline.slice(5,7))-Number(today.slice(5,7))+1;
      monthly=Math.ceil(remaining/100/months)*100;
    }
    return {saved,remaining,status,monthly,percent:saved/g.target*100};
  };
  const reportRange = (kind,year,part) => {
    if (!Number.isInteger(year) || year<1 || year>9998) fail('Укажите год от 1 до 9998.');
    const months=kind==='year'?12:kind==='quarter'?3:1;
    if (!['month','quarter','year'].includes(kind) || !Number.isInteger(part) || part<1 || part>(kind==='quarter'?4:kind==='month'?12:1)) fail('Выберите корректный отчётный период.');
    const month=kind==='year'?0:(part-1)*months;
    const start=new Date(2000,month,1,12); start.setFullYear(year);
    const end=new Date(start); end.setMonth(end.getMonth()+months); end.setDate(0);
    const prev=new Date(start); prev.setMonth(prev.getMonth()-months);
    return {from:date(start),to:date(end),previousFrom:date(prev),previousTo:shift(date(start),-1)};
  };
  const previousRange = (from,to) => {
    const days=Math.round((Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000)+1;
    return {from:shift(from,-days),to:shift(from,-1)};
  };
  const dynamics = (ops,from,to,daily) => {
    const bins=new Map();
    let cursor=from;
    while (cursor<=to) {
      const key=daily?cursor:cursor.slice(0,7); bins.set(key,[]);
      if (daily ? cursor===to : cursor.slice(0,7)===to.slice(0,7)) break;
      if (daily) cursor=shift(cursor,1);
      else { const d=new Date(cursor.slice(0,7)+'-01T12:00:00'); d.setMonth(d.getMonth()+1); cursor=date(d); }
    }
    for (const op of ops) { const key=daily?op.date:op.date.slice(0,7); bins.get(key)?.push(op); }
    return [...bins].map(([key,rows])=>({key,...stats(rows)}));
  };
  const trends = (state,from,to,daily,participant='',today=date()) => {
    if (!validDate(from) || !validDate(to) || from>to) fail('Укажите корректный период: начало не позже конца.');
    const end=to<today?to:today;
    if (from>end) return [];
    const ops=state.operations.filter(op=>inRange(op,from,end));
    const rows=dynamics(ops.filter(op=>!participant||op.participant===participant),from,end,daily);
    const movements=new Map(rows.map(row=>[row.key,[]]));
    for (const op of ops) movements.get(daily?op.date:op.date.slice(0,7)).push(op);
    let balance=sum(Object.values(snapshot(state,from,true).accounts));
    return rows.map((row,index)=>{
      const movement=flow(movements.get(row.key));
      balance=int(balance+int(movement.in-movement.out));
      const until=daily?row.key:index===rows.length-1?end:shift(rows[index+1].key+'-01',-1);
      return {...row,balance,until};
    });
  };
  const groupedDynamics = (ops,from,to,grouping='month',participant='',today=date()) => {
    if (!validDate(from) || !validDate(to) || from>to) fail('Укажите корректный период: начало не позже конца.');
    if (!['month','week'].includes(grouping)) fail('Выберите месяцы или недели.');
    const end=to<today?to:today,bins=new Map();
    const keyFor=value=>grouping==='month'?value.slice(0,7):shift(value,-((new Date(value+'T12:00:00').getDay()+6)%7));
    let cursor=from;
    while(cursor<=end){
      const key=keyFor(cursor),start=grouping==='month'?key+'-01':key;
      let fullEnd;
      if(grouping==='week')fullEnd=shift(start,6);
      else {const next=new Date(start+'T12:00:00');next.setMonth(next.getMonth()+1);next.setDate(0);fullEnd=date(next);}
      // Compare calendar timestamps too, so a week crossing year 9999 is clipped correctly.
      const until=Date.parse(fullEnd+'T12:00:00')<=Date.parse(end+'T12:00:00')?fullEnd:end;
      bins.set(key,{from:cursor,to:until,partial:cursor!==start||until!==fullEnd,ops:[]});
      if(until===end)break;
      cursor=shift(until,1);
    }
    for(const op of ops)if(inRange(op,from,end)&&(!participant||op.participant===participant))bins.get(keyFor(op.date))?.ops.push(op);
    return [...bins.values()].map(({ops,...interval})=>{const totals=stats(ops);return {...interval,income:totals.income,expense:totals.expense};});
  };
  return {KEY,categories,priorities,incomeCategories,types,transfers,incoming,outgoing,isDivorce,divisionPlan,recalculateDivision,fail,int,sum,money,percent,date,validDate,shift,displayDate,amount,uid,timestamp,empty,suggested,budgetEntries,stats,inRange,flow,snapshot,validate,commit,load,add,editAmount,removeOperation,resetCounters,counters,resetAll,goalProgress,reportRange,previousRange,dynamics,trends,groupedDynamics};
};

const Budget = (() => {
  const priorities = ["Обязательные", "Необходимые", "Дополнительные", "Необязательные", "Развивающие"];
  const categories = [
    { name: "развод с женой", priority: 0, items: ["Раздел имущества — 50%"] },
    { name: "Жильё и коммунальные услуги", priority: 0, items: ["Аренда", "Ипотека", "Электричество", "Вода", "Отопление", "Газ", "Вывоз мусора", "Ремонт", "Обслуживание жилья"] },
    { name: "Продукты и питание", priority: 1, items: ["Продукты", "Супермаркеты", "Рынки", "Кафе", "Рестораны", "Доставка еды", "Питание на работе"] },
    { name: "Транспорт", priority: 1, items: ["Такси", "Автобусы", "Бензин", "Ежегодное ТО", "Штрафы", "Страховка", "Ремонт автомобиля", "Парковка", "Автомойка"] },
    { name: "Одежда и внешний вид", priority: 2, items: ["Одежда", "Обувь", "Аксессуары", "Парикмахерская"] },
    { name: "Здоровье и медицина", priority: 1, items: ["Лекарства", "Анализы", "Обследования", "Консультации врачей", "Стоматология"] },
    { name: "Спорт и физическое развитие", priority: 4, items: ["Тренажёрный зал", "Спортивное питание", "Инвентарь", "Тренер", "Бассейн"] },
    { name: "Связь и цифровые услуги", priority: 1, items: ["Интернет", "Мобильная связь", "ChatGPT", "Claude", "Cursor", "Онлайн-подписки", "Облачные сервисы"] },
    { name: "Развлечения и досуг", priority: 3, items: ["Развлекательные мероприятия", "Кино", "Концерты", "Игры", "Хобби"] },
    { name: "Путешествия и отдых", priority: 3, items: ["Авиабилеты", "Билеты на поезд", "Гостиницы", "Туры", "Экскурсии", "Отпуск", "Карманные траты"] },
    { name: "Кредиты и рассрочки", priority: 0, items: ["Кредиты", "Проценты", "Kaspi-магазин"] },
    { name: "Техника", priority: 2, items: ["Техника"] },
    { name: "Образование и развитие", priority: 4, items: ["Образование", "Онлайн-курсы", "Профессиональные навыки"] }
  ];

return createBudgetModel(categories, priorities);
})();

// Одна строковая версия служит и предпросмотром, и текстом для буфера обмена.
const monthlyMessengerReport = (B,state,range,participant='',today=B.date()) => {
  const relevant=state.operations.filter(op=>!participant||op.participant===participant);
  const current=relevant.filter(op=>B.inRange(op,range.from,range.to));
  const totals=B.stats(current),previous=B.stats(relevant.filter(op=>B.inRange(op,range.previousFrom,range.previousTo)));
  const money=value=>B.money(value).replace(/[\u00a0\u202f]/g,' ');
  const signed=value=>(value>0?'+':value<0?'−':'')+money(Math.abs(value));
  const comparison=(label,key,withPercent=true)=>{
    const delta=B.int(totals[key]-previous[key]);
    let suffix='';
    if(withPercent){
      const rate=previous[key] ? Math.round(delta/previous[key]*1000)/10 : null;
      suffix=rate===null?' (Нет базы для сравнения)':` (${rate>0?'+':rate<0?'−':''}${Math.abs(rate).toLocaleString('ru-RU',{maximumFractionDigits:1})}%)`;
    }
    return `${label}: было ${money(previous[key])}; изменение ${signed(delta)}${suffix}`;
  };
  const categories=new Map();
  for(const op of B.budgetEntries(current).filter(op=>op.type==='expense'))categories.set(op.category,B.int((categories.get(op.category)||0)+op.cents));
  const top=[...categories].filter(([,value])=>value>0).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ru')).slice(0,3);
  const monthName=value=>new Date(value+'T12:00:00').toLocaleDateString('ru-RU',{month:'long'});
  const previousMonths=['январём','февралём','мартом','апрелем','маем','июнем','июлем','августом','сентябрём','октябрём','ноябрём','декабрём'];
  const scope=participant?state.participants.find(p=>p.id===participant)?.name:'Все участники';
  return [
    `Отчёт за ${monthName(range.from)} ${Number(range.from.slice(0,4))}`,
    `Участник: ${scope}`,
    ...(range.to>today?['Период ещё не завершён','Сравнение с полным предыдущим месяцем']:[]),
    '',`Доходы: ${money(totals.income)}`,`Расходы: ${money(totals.expense)}`,`Результат: ${money(totals.result)}`,
    '','Самые затратные категории:',
    ...(top.length?top.map(([name,value],i)=>`${i+1}. ${name}: ${money(value)}`):['Расходов нет']),
    '',`Сравнение с ${previousMonths[Number(range.previousFrom.slice(5,7))-1]} ${Number(range.previousFrom.slice(0,4))}:`,
    comparison('Доходы','income'),comparison('Расходы','expense'),comparison('Результат','result',false)
  ].join('\n');
};

// Minimal Office Open XML workbook in an uncompressed ZIP; no external dependencies.
const BudgetExport = (() => {
  const xml = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const cash = cents => ({value:cents/100,style:cents%100?5:2});
  const ratio = value => value===null?'Нет доходов':{value:value/100,style:3};
  const day = value => value<'1900-03-01'?value:{value:(Date.parse(value+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000,style:4};
  const reportSheets = (B,state,range,participant,title,daily) => {
    const all=state.operations.filter(op=>!participant||op.participant===participant);
    const ops=all.filter(op=>B.inRange(op,range.from,range.to));
    const stats=B.stats(ops),previous=B.stats(all.filter(op=>B.inRange(op,range.previousFrom,range.previousTo)));
    const scope=participant?state.participants.find(p=>p.id===participant)?.name:'Все участники';
    const sheets=[];
    const sheet=(name,headers,rows)=>sheets.push({name,rows:[[state.projectName],[title],[`${range.from} — ${range.to}`],[scope],[],headers,...rows]});
    const comparison=(label,current,old)=>[[label+' — предыдущий период',cash(old)],[label+' — изменение',cash(current-old)],[label+' — изменение, %',old?{value:(current-old)/old,style:3}:'Нет базы для сравнения']];
    sheet('Итоги',['Показатель','Значение'],[
      ['С',day(range.from)],['По',day(range.to)],['Доходы',cash(stats.income)],['Расходы',cash(stats.expense)],['Результат',cash(stats.result)],['Доля остатка',ratio(stats.rate)],
      ['Прибыль от продаж инвестиций',cash(stats.profit)],['Убытки от продаж инвестиций',cash(stats.loss)],['Результат с учётом убытков',cash(stats.adjusted)],
      ['Предыдущий период',`${range.previousFrom} — ${range.previousTo}`],...comparison('Доходы',stats.income,previous.income),...comparison('Расходы',stats.expense,previous.expense),
      ['Статус периода',range.to>B.date()?'Период ещё не завершён':'Завершён'],['Сравнение','С полным предыдущим календарным периодом'],['Данные',ops.length?'Фактические операции':'Операций нет']
    ]);
    const entries=B.budgetEntries(ops);
    for (const type of ['income','expense']) {
      const rows=[],total=stats[type==='income'?'income':'expense'];
      for (const category of type==='income'?B.incomeCategories:B.categories) {
        const cat=entries.filter(op=>op.type===type&&op.category===category.name);
        const catSum=B.sum(cat.map(op=>op.cents));rows.push([category.name,'Всего',cash(catSum),{value:total?catSum/total:0,style:3}]);
        for (const sub of category.items) {const value=B.sum(cat.filter(op=>op.subcategory===sub).map(op=>op.cents));rows.push([category.name,sub,cash(value),{value:total?value/total:0,style:3}]);}
      }
      sheet(type==='income'?'Доходы':'Расходы',['Категория','Подкатегория','Сумма','Доля'],rows);
    }
    sheet('Приоритеты',['Приоритет','Сумма','Доля'],B.priorities.map(priority=>{const cents=B.sum(entries.filter(op=>op.type==='expense'&&op.priority===priority).map(op=>op.cents));return [priority,cash(cents),{value:stats.expense?cents/stats.expense:0,style:3}];}));
    sheet('Динамика',['Период','Доходы','Расходы','Результат'],B.dynamics(ops,range.from,range.to,daily).map(row=>[daily?day(row.key):row.key,cash(row.income),cash(row.expense),cash(row.result)]));
    const name=(list,id)=>state[list].find(item=>item.id===id)?.name||'';
    sheet('Операции',['Дата','Вид','Сумма / выручка','Категория','Подкатегория','Приоритет','Участник','Со счёта / счёт','На счёт','Себестоимость','Комментарий','Долг / инвестиция / цель'],ops.map(op=>[
      day(op.date),B.types[op.type],cash(op.cents),op.category||(op.type==='sell'?'Пассивный доход':''),op.subcategory||(op.type==='sell'?'Прибыль от продажи акций':''),op.priority||'',name('participants',op.participant),name('accounts',op.account),name('accounts',op.to),op.type==='sell'?cash(op.cost):'',op.comment,op.division?['accounts','assets'].flatMap(kind=>op.division[kind].map(row=>`${name(kind,row.id)}: −${B.money(row.cents)}`)).join(' · '):[name('debts',op.debt),name('assets',op.asset),name('goals',op.goal)].filter(Boolean).join(' · ')
    ]));
    if (!participant) {
      const before=B.snapshot(state,range.from,true),after=B.snapshot(state,range.to),rows=[];
      for (const [type,label] of Object.entries(B.types)) {const flow=B.flow(ops.filter(op=>op.type===type));rows.push([label,cash(flow.in),cash(flow.out)]);}
      const flow=B.flow(ops);rows.push(['Всего без внутренних переводов',cash(flow.in),cash(flow.out)],[],['Остатки всего бюджета','На начало','На конец']);
      for (const a of state.accounts) rows.push([a.name,cash(before.accounts[a.id]),cash(after.accounts[a.id])]);
      rows.push(['Всего денег',cash(B.sum(Object.values(before.accounts))),cash(B.sum(Object.values(after.accounts)))]);
      for (const direction of ['owe','owed']) {const debts=state.debts.filter(d=>d.direction===direction);rows.push([direction==='owe'?'Я должен':'Мне должны',cash(B.sum(debts.map(d=>before.debts[d.id]))),cash(B.sum(debts.map(d=>after.debts[d.id])))]);}
      rows.push(['Инвестиции по себестоимости',cash(B.sum(Object.values(before.assets))),cash(B.sum(Object.values(after.assets)))]);
      sheet('Движение денег',['Вид операции','Поступления','Списания'],rows);
    }
    return sheets;
  };
  const zip = entries => {
    const encoder=new TextEncoder(),files=[],directory=[];let offset=0;
    const table=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
    const crc=bytes=>{let result=0xffffffff;for(const byte of bytes)result=table[(result^byte)&255]^(result>>>8);return (result^0xffffffff)>>>0;};
    const header=size=>{const bytes=new Uint8Array(size);return {bytes,view:new DataView(bytes.buffer)};};
    for (const [path,content] of entries) {
      const name=encoder.encode(path),data=encoder.encode(content),checksum=crc(data),local=header(30+name.length),central=header(46+name.length);
      local.view.setUint32(0,0x04034b50,true);local.view.setUint16(4,20,true);local.view.setUint16(6,0x0800,true);local.view.setUint16(12,0x21,true);local.view.setUint32(14,checksum,true);local.view.setUint32(18,data.length,true);local.view.setUint32(22,data.length,true);local.view.setUint16(26,name.length,true);local.bytes.set(name,30);
      central.view.setUint32(0,0x02014b50,true);central.view.setUint16(4,20,true);central.view.setUint16(6,20,true);central.view.setUint16(8,0x0800,true);central.view.setUint16(14,0x21,true);central.view.setUint32(16,checksum,true);central.view.setUint32(20,data.length,true);central.view.setUint32(24,data.length,true);central.view.setUint16(28,name.length,true);central.view.setUint32(42,offset,true);central.bytes.set(name,46);
      files.push(local.bytes,data);directory.push(central.bytes);offset+=local.bytes.length+data.length;
    }
    const size=directory.reduce((n,bytes)=>n+bytes.length,0),end=header(22);end.view.setUint32(0,0x06054b50,true);end.view.setUint16(8,entries.length,true);end.view.setUint16(10,entries.length,true);end.view.setUint32(12,size,true);end.view.setUint32(16,offset,true);
    const result=new Uint8Array(offset+size+22);let cursor=0;for(const bytes of [...files,...directory,end.bytes]){result.set(bytes,cursor);cursor+=bytes.length;}return result;
  };
  const xlsx = sheets => {
    const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const doc=body=>'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+body;
    const column = i => {let result='';for(i++;i;i=Math.floor((i-1)/26))result=String.fromCharCode(65+(i-1)%26)+result;return result;};
    const entries=[
      ['[Content_Types].xml',doc('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+sheets.map((s,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>')],
      ['_rels/.rels',doc('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>')],
      ['xl/workbook.xml',doc(`<workbook xmlns="${ns}" xmlns:r="${rel}"><bookViews><workbookView/></bookViews><sheets>`+sheets.map((s,i)=>`<sheet name="${xml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')+'</sheets></workbook>')],
      ['xl/_rels/workbook.xml.rels',doc('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')+`<Relationship Id="rId${sheets.length+1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`)],
      ['xl/styles.xml',doc(`<styleSheet xmlns="${ns}"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0 &quot;₸&quot;"/><numFmt numFmtId="165" formatCode="dd.mm.yyyy"/><numFmt numFmtId="166" formatCode="#,##0.00 &quot;₸&quot;"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6">`+[0,0,164,10,165,166].map((format,i)=>`<xf numFmtId="${format}" fontId="${i===1?1:0}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`).join('')+'<\/cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')]
    ];
    sheets.forEach((sheet,i)=>{
      const maxColumns=Math.max(1,...sheet.rows.map(row=>row.length));
      const cols=Array.from({length:maxColumns},(_,c)=>`<col min="${c+1}" max="${c+1}" width="${c===10?60:c===0?34:24}" customWidth="1"/>`).join('');
      const rows=sheet.rows.map((row,r)=>`<row r="${r+1}">`+row.map((cell,c)=>{
        const address=column(c)+(r+1),typed=cell&&typeof cell==='object',value=typed?cell.value:cell,style=typed?cell.style:(r===0||r===5?1:0);
        if(typeof value==='number'){if(!Number.isFinite(value))throw new Error('Некорректное число в отчёте.');return `<c r="${address}" s="${style}"><v>${value}</v></c>`;}
        return `<c r="${address}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value??'')}</t></is></c>`;
      }).join('')+'</row>').join('');
      entries.push([`xl/worksheets/sheet${i+1}.xml`,doc(`<worksheet xmlns="${ns}"><dimension ref="A1:${column(maxColumns-1)}${sheet.rows.length}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="6" topLeftCell="A7" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${rows}</sheetData><pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/></worksheet>`)]);
    });
    return zip(entries);
  };
  return {reportSheets,xlsx};
})();

// Интерфейс не использует сеть и выводит пользовательский текст через textContent.
const startBudgetUI = function(B) {
  const $=id=>document.getElementById(id);
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  const text=(tag,value,cls='')=>el(tag,cls,value);
  const button=(label,action,cls='')=>{const n=el('button',cls,label);n.type='button';n.addEventListener('click',action);return n;};
  const options=(control,items,placeholder='Выберите')=>{const saved=control.value;control.replaceChildren(new Option(placeholder,''),...items.map(item=>new Option(item.name,item.id)));if(items.some(i=>i.id===saved))control.value=saved;};
  const names=items=>items.map(name=>({id:name,name}));
  let state=B.empty(),readable=true,storedBudget=null;
  const storageMessage=message=>{$('storage-error').textContent=message;$('storage-error').hidden=false;};
  try {
    // Remember exactly the version used by load, including a possible legacy migration.
    state=B.load({
      getItem:key=>{const value=localStorage.getItem(key);if(key===B.KEY)storedBudget=value;return value;},
      setItem:(key,value)=>{localStorage.setItem(key,value);if(key===B.KEY)storedBudget=value;}
    });
  } catch(error) {readable=false;storageMessage('Не удалось прочитать или перенести бюджет. Добавление приостановлено, исходные данные сохранены. '+error.message+' Проверьте доступ к хранилищу и обновите страницу.');}
  if (state.resetPending) {readable=false;storageMessage('Сброс ещё не завершён. Старые данные не будут импортированы. В настройках нажмите «Завершить очистку».');}
  const clone=()=>JSON.parse(JSON.stringify(state));
  const conflictMessage='Бюджет изменён в другой вкладке. Изменения этой вкладки не сохранены. Скопируйте нужные значения из полей и обновите страницу.';
  const assertCurrent=()=>{
    if(localStorage.getItem(B.KEY)!==storedBudget){storageMessage(conflictMessage);B.fail(conflictMessage);}
  };
  // Serialize the version check and mutation across tabs where Web Locks is supported.
  const mutate=action=>{
    const guarded=()=>{assertCurrent();return action();};
    return navigator.locks?.request ? navigator.locks.request(B.KEY,guarded) : Promise.resolve().then(guarded);
  };
  window.addEventListener('storage',event=>{
    if(event.storageArea===localStorage&&(event.key===B.KEY||event.key===null)){
      if(localStorage.getItem(B.KEY)!==storedBudget)storageMessage(conflictMessage);
    }
  });
  const persist=next=>{
    if(!readable)B.fail('Добавление приостановлено из-за ошибки хранилища.');
    assertCurrent();
    B.validate(next);
    try {B.commit(localStorage,next);} catch(error) {storageMessage('Не удалось сохранить данные. Запись не добавлена, поля оставлены в форме. Проверьте доступ и свободное место в хранилище.');throw error;}
    state=next;storedBudget=JSON.stringify(next);$('storage-error').hidden=true;
  };
  const field=(form,id,label,type='text',items=[])=>{
    const box=el('div','field'); const lab=el('label','',label);lab.htmlFor=id;
    const input=el(type==='select'?'select':type==='textarea'?'textarea':'input');input.id=id;input.name=id;
    if(!['select','textarea'].includes(type))input.type=type;
    if(type==='select')options(input,items);
    if(type==='textarea')input.rows=2;
    const error=el('span','error');error.id=id+'-error';input.setAttribute('aria-describedby',error.id);
    input.addEventListener('input',()=>{error.textContent='';input.removeAttribute('aria-invalid');});
    input.addEventListener('change',()=>{error.textContent='';input.removeAttribute('aria-invalid');});
    box.append(lab,input,error);form.append(box);return {box,input,error};
  };
  const forms=[];
  const buildForm=(host,prefix,definitions,onSubmit,label='Сохранить')=>{
    const form=el('form');form.noValidate=true;
    const grid=el('div','form-grid');form.append(grid);
    const controls={};
    for(const d of definitions){controls[d.key]=field(grid,prefix+'-'+d.key,d.label,d.type||'text',d.items||[]);if(d.money)controls[d.key].input.inputMode='numeric';if(d.required)controls[d.key].input.required=true;}
    const footer=el('div','form-footer'),submit=el('button','primary',label);submit.type='submit';
    const status=el('p','form-status');status.setAttribute('role','status');footer.append(submit,status);form.append(footer);
    $(host).append(form);
    const api={form,controls,value:key=>controls[key].input.value,show:(key,show)=>{controls[key].box.hidden=!show;controls[key].input.disabled=!show;},set:(key,value)=>{controls[key].input.value=value;},status};
    api.clear=()=>{
      for(const [key,c] of Object.entries(controls)){c.input.value=key==='date'?B.date():key==='initial'?'0':'';c.error.textContent='';c.input.removeAttribute('aria-invalid');}
      status.textContent='';status.className='form-status';api.onClear?.();
    };
    footer.insertBefore(button('Очистить поля',()=>api.clear()),status);
    form.addEventListener('submit',async event=>{
      event.preventDefault();status.textContent='';status.className='form-status';
      Object.values(controls).forEach(c=>{c.error.textContent='';c.input.removeAttribute('aria-invalid');});
      try {
        await mutate(()=>{
          for(const [key,c] of Object.entries(controls))if(!c.input.disabled&&c.input.required&&!c.input.value.trim())B.fail('Заполните поле.',key);
          onSubmit(api);renderAll();status.textContent='Сохранено.';
        });
      } catch(error) {
        const c=controls[error.field];
        if(c&&!c.input.disabled){c.error.textContent=error.message;c.input.setAttribute('aria-invalid','true');c.input.focus();}
        else {status.textContent=error.message||'Не удалось сохранить данные.';status.className='form-status error';}
      }
    });
    forms.push(api);return api;
  };
  const moneyValue=(f,key,zero=false,signed=false)=>{const value=B.amount(f.value(key),zero,signed);if(value===null)B.fail('Введите '+(signed?'сумму':zero?'неотрицательную':'положительную')+' в целых тенге.',key);return value;};
  const tone=(number,kind='balance')=>number===0?'tone-neutral':kind==='income'?'tone-positive':kind==='expense'?'tone-negative':number>0?'tone-positive':'tone-negative';
  const cash=(number,kind='balance')=>({text:B.money(number),tone:tone(number,kind)});
  const styled=(value,number)=>({text:value,tone:tone(number)});
  const chartColors={income:'#36d399',expense:'#ff6b7a',balance:'#70a9ff'};
  const displayTable=(headers,rows)=>{
    const wrap=el('div','table-wrap');wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',headers.join(', '));
    const table=el('table'),head=el('thead'),tr=el('tr');headers.forEach(h=>{const th=text('th',h);th.scope='col';tr.append(th);});head.append(tr);table.append(head);
    const body=el('tbody');rows.forEach(row=>{const line=el('tr');if(['Итого','Всего денег','Всего без внутренних переводов'].includes(row[0]))line.className='total-row';row.forEach(value=>line.append(value&&typeof value==='object'?text('td',value.text,value.tone):text('td',String(value))));body.append(line);});table.append(body);wrap.append(table);return wrap;
  };
  const metric=(label,value,color='')=>{const div=el('div','metric');div.append(text('span',label),text('strong',value,color));return div;};
  const metrics=stats=>{const n=el('div','metrics');n.append(metric('Доходы',B.money(stats.income),tone(stats.income,'income')),metric('Расходы',B.money(stats.expense),tone(stats.expense,'expense')),metric('Результат',B.money(stats.result),tone(stats.result)));return n;};
  const chooseView=id=>{
    document.querySelectorAll('.view').forEach(n=>n.hidden=n.id!=='view-'+id);
    document.querySelectorAll('[data-view]').forEach(n=>{if(n.dataset.view===id)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current');});
    if(id==='analytics')renderAnalytics();if(id==='reports')renderReport();
  };
  document.querySelectorAll('[data-view]').forEach(n=>n.addEventListener('click',()=>chooseView(n.dataset.view)));
  const createRange=(host,defaultMonth=false)=>{
    const box=el('fieldset','period');box.append(text('legend','Период операций'));
    const grid=el('div','range-fields'),from=field(grid,host+'-from','С','date').input,to=field(grid,host+'-to','По','date').input;box.append(grid);
    const presets=el('div','presets'),error=el('p','error');error.setAttribute('role','alert');box.append(presets,error);$(host).append(box);
    const api={from,to,changed:()=>{},get:()=>{
      error.textContent='';
      if((from.value&&!B.validDate(from.value))||(to.value&&!B.validDate(to.value))||(from.value&&to.value&&from.value>to.value)){error.textContent='Укажите корректный период: начало не позже конца.';return null;}
      return {from:from.value,to:to.value};
    }};
    const setPeriod=(period)=>{
      const today=B.date();from.value=period==='all'?'':period==='month'?today.slice(0,7)+'-01':B.shift(today,1-Number(period));to.value=period==='all'?'':today;
      [...presets.children].forEach(n=>n.setAttribute('aria-pressed',String(n.dataset.period===period)));
    };
    [['1','Сутки'],['7','7 дней'],['14','14 дней'],['month','Месяц'],['all','Всё время']].forEach(([id,label])=>{const b=button(label,()=>{setPeriod(id);api.changed();});b.dataset.period=id;presets.append(b);});
    [from,to].forEach(n=>n.addEventListener('change',()=>{[...presets.children].forEach(b=>b.setAttribute('aria-pressed','false'));api.changed();}));
    api.reset=()=>{setPeriod(defaultMonth?'month':'all');error.textContent='';};
    api.reset();return api;
  };
  const makeEntryForm=(host,prefix,advanced)=>{
    const typeItems=Object.entries(B.types).filter(([id])=>advanced||['expense','income'].includes(id)).map(([id,name])=>({id,name}));
    const f=buildForm(host,prefix,[
      {key:'type',label:'Вид операции',type:'select',items:typeItems,required:true},
      {key:'amount',label:'Сумма',money:true,required:true},
      {key:'date',label:'Дата',type:'date',required:true},
      {key:'participant',label:'Участник',type:'select',required:true},
      {key:'account',label:advanced?'Счёт / откуда':'Счёт',type:'select',required:true},
      {key:'to',label:'На счёт',type:'select',required:true},
      {key:'category',label:'Категория',type:'select',required:true},
      {key:'subcategory',label:'Подкатегория',type:'select',required:true},
      {key:'priority',label:'Приоритет · можно изменить',type:'select',items:names(B.priorities),required:true},
      {key:'debt',label:'Долг',type:'select',required:true},
      {key:'asset',label:'Инвестиция',type:'select',required:true},
      {key:'cost',label:'Себестоимость проданной части',money:true,required:true},
      {key:'goal',label:'Цель · необязательно',type:'select'},
      {key:'comment',label:'Комментарий · необязательно',type:'textarea'}
    ],f=>{
      const type=f.value('type'),special=B.isDivorce({type,category:f.value('category')}),op={type,cents:special?1:moneyValue(f,'amount'),date:f.value('date'),account:special?state.accounts[0].id:f.value('account'),participant:f.value('participant'),comment:f.value('comment').trim()};
      if(B.transfers.includes(type))op.to=f.value('to');
      if(['income','expense'].includes(type)){op.category=f.value('category');op.subcategory=f.value('subcategory');if(type==='expense')op.priority=f.value('priority');}
      if(['borrow','repay','lend','collect'].includes(type))op.debt=f.value('debt');
      if(['buy','sell'].includes(type))op.asset=f.value('asset');
      if(type==='sell')op.cost=moneyValue(f,'cost');
      if(['save','withdraw'].includes(type)&&f.value('goal'))op.goal=f.value('goal');
      persist(B.add(state,op));f.set('amount','');f.set('comment','');f.set('cost','');f.set('date',B.date());
    },'Добавить операцию');
    const divisionPreview=text('p','','hint');divisionPreview.setAttribute('role','status');f.controls.amount.box.append(divisionPreview);
    const refreshDivision=()=>{
      const special=B.isDivorce({type:f.value('type'),category:f.value('category')});
      f.controls.amount.input.readOnly=special;f.controls.amount.input.required=!special;
      f.show('account',!special);divisionPreview.hidden=!special;
      if (!special) {if(f.controls.amount.input.dataset.calculated){f.set('amount','');delete f.controls.amount.input.dataset.calculated;}return;}
      f.controls.amount.input.dataset.calculated='true';
      try {
        const plan=B.divisionPlan(state,f.value('date'));f.set('amount',String(plan.cents/100));
        const parts=['accounts','assets'].flatMap(kind=>plan.division[kind].map(row=>`${state[kind].find(a=>a.id===row.id).name}: −${B.money(row.cents)}`));
        divisionPreview.textContent='После сохранения: '+parts.join('; ')+'. Накопления — счета целей и операций пополнения/снятия. Цели на этих счетах тоже уменьшаются. Половина округляется до целого тенге; нулевые и отрицательные остатки не списываются. Повторная запись спишет половину оставшегося.';
        if(!plan.cents)divisionPreview.textContent='Нет положительного остатка для списания.';
      } catch(error) {f.set('amount','');divisionPreview.textContent=error.message;}
    };
    const refreshSubcategory=()=>{
      const list=f.value('type')==='income'?B.incomeCategories:B.categories;
      const cat=list.find(c=>c.name===f.value('category'));
      options(f.controls.subcategory.input,names(cat?.items||[]),cat?'Выберите подкатегорию':'Сначала выберите категорию');
      f.set('subcategory','');f.controls.subcategory.input.disabled=!cat;f.set('priority','');
      if(B.isDivorce({type:f.value('type'),category:f.value('category')})){f.set('subcategory',cat.items[0]);f.set('priority',B.suggested(cat,cat.items[0]));}
      refreshDivision();
    };
    const update=()=>{
      const type=f.value('type'),entry=['expense','income'].includes(type);
      f.show('category',entry);f.show('subcategory',entry);f.show('priority',type==='expense');
      f.show('to',B.transfers.includes(type));f.show('debt',['borrow','repay','lend','collect'].includes(type));
      f.show('asset',['buy','sell'].includes(type));f.show('cost',type==='sell');f.show('goal',['save','withdraw'].includes(type));
      options(f.controls.category.input,names((type==='income'?B.incomeCategories:B.categories).map(c=>c.name)));f.set('category','');refreshSubcategory();f.refreshResources();
    };
    f.refreshResources=()=>{
      options(f.controls.account.input,state.accounts);options(f.controls.to.input,state.accounts);
      options(f.controls.debt.input,state.debts.filter(d=>d.direction===(['borrow','repay'].includes(f.value('type'))?'owe':'owed')));
      options(f.controls.asset.input,state.assets);options(f.controls.goal.input,state.goals,'Без привязки к цели');
      options(f.controls.participant.input,state.participants);if(!f.value('participant'))f.set('participant',state.currentParticipant);
      if(state.accounts.length===1)f.set('account',state.accounts[0].id);
      refreshDivision();
    };
    f.controls.type.input.addEventListener('change',update);
    f.controls.category.input.addEventListener('change',refreshSubcategory);
    f.controls.date.input.addEventListener('change',refreshDivision);
    f.controls.subcategory.input.addEventListener('change',()=>{const cat=B.categories.find(c=>c.name===f.value('category'));if(f.value('type')==='expense')f.set('priority',cat&&f.value('subcategory')?B.suggested(cat,f.value('subcategory')):'');});
    const syncGoalAccount=()=>{const g=state.goals.find(g=>g.id===f.value('goal'));if(g)f.set(f.value('type')==='save'?'to':'account',g.account);};
    f.controls.goal.input.addEventListener('change',syncGoalAccount);
    f.onClear=()=>{f.set('type','expense');f.set('participant',state.currentParticipant);update();};
    f.set('type','expense');f.set('date',B.date());update();f.update=update;f.syncGoalAccount=syncGoalAccount;return f;
  };
  const entryForm=makeEntryForm('budget-form-host','entry',false),operationForm=makeEntryForm('operation-form-host','operation',true);
  const resourceForm=buildForm('resource-form-host','resource',[
    {key:'kind',label:'Что добавить',type:'select',items:[{id:'accounts',name:'Счёт'},{id:'debts',name:'Долг'},{id:'assets',name:'Инвестиция'}],required:true},
    {key:'name',label:'Название',required:true},
    {key:'initial',label:'Начальный остаток',money:true,required:true},
    {key:'direction',label:'Направление долга',type:'select',items:[{id:'owe',name:'Я должен'},{id:'owed',name:'Мне должны'}],required:true}
  ],f=>{
    const kind=f.value('kind'),next=clone(),record={id:B.uid(),name:f.value('name').trim()};
    if(kind!=='assets')record.initial=moneyValue(f,'initial',true,kind==='accounts');
    if(kind==='debts')record.direction=f.value('direction');next[kind].push(record);persist(next);f.set('name','');f.set('initial','0');
  },'Добавить');
  const resourceKind=()=>{const kind=resourceForm.value('kind');resourceForm.show('initial',kind!=='assets');resourceForm.show('direction',kind==='debts');};
  resourceForm.set('kind','accounts');resourceForm.set('initial','0');resourceKind();resourceForm.controls.kind.input.addEventListener('change',resourceKind);
  resourceForm.onClear=()=>{resourceForm.set('kind','accounts');resourceKind();};
  const goalForm=buildForm('goal-form-host','goal',[
    {key:'name',label:'Название цели',required:true}, {key:'target',label:'Целевая сумма',money:true,required:true},
    {key:'account',label:'Накопительный счёт',type:'select',required:true}, {key:'initial',label:'Уже отложено на счёте',money:true,required:true},
    {key:'deadline',label:'Срок · необязательно',type:'date'}
  ],f=>{const next=clone();next.goals.push({id:B.uid(),name:f.value('name').trim(),target:moneyValue(f,'target'),initial:moneyValue(f,'initial',true),account:f.value('account'),deadline:f.value('deadline'),startDate:B.date(),createdAt:B.timestamp(state)});persist(next);f.set('name','');f.set('target','');f.set('initial','0');f.set('deadline','');},'Создать цель');
  goalForm.set('initial','0');
  goalForm.onClear=()=>{options(goalForm.controls.account.input,state.accounts);if(state.accounts.length===1)goalForm.set('account',state.accounts[0].id);};
  const projectForm=buildForm('project-form-host','project',[
    {key:'projectName',label:'Название проекта',required:true}
  ],f=>{const next=clone();next.projectName=f.value('projectName').trim();persist(next);});
  projectForm.set('projectName',state.projectName);projectForm.controls.projectName.input.maxLength=80;
  const participantForm=buildForm('participant-form-host','participant',[
    {key:'name',label:'Имя участника',required:true}
  ],f=>{const next=clone();next.participants.push({id:B.uid(),name:f.value('name').trim()});persist(next);f.set('name','');},'Добавить участника');
  participantForm.controls.name.input.maxLength=50;
  const renameForm=buildForm('rename-form-host','rename',[
    {key:'participant',label:'Участник',type:'select',required:true},{key:'name',label:'Новое имя',required:true}
  ],f=>{const next=clone(),person=next.participants.find(p=>p.id===f.value('participant'));if(!person)B.fail('Выберите участника.','participant');person.name=f.value('name').trim();persist(next);});
  renameForm.controls.name.input.maxLength=50;
  renameForm.controls.participant.input.addEventListener('change',()=>renameForm.set('name',state.participants.find(p=>p.id===renameForm.value('participant'))?.name||''));
  const currentParticipant=field($('current-participant-host'),'current-participant','Текущий участник','select').input;
  currentParticipant.addEventListener('change',async()=>{
    try{await mutate(()=>{persist({...state,currentParticipant:currentParticipant.value});entryForm.set('participant',state.currentParticipant);operationForm.set('participant',state.currentParticipant);renderAll();});}
    catch(error){currentParticipant.value=state.currentParticipant;storageMessage(error.message);}
  });
  const budgetRange=createRange('budget-period'),journalRange=createRange('journal-period'),analyticsRange=createRange('analytics-period',true);
  const budgetParticipant=field($('budget-participant-host'),'budget-participant','Участник','select').input;
  const journalParticipant=field($('journal-filters'),'journal-participant','Участник','select').input;
  const analyticsParticipant=field($('analytics-participant-host'),'analytics-participant','Участник','select').input;
  const filterType=field($('journal-filters'),'filter-type','Вид операции','select',Object.entries(B.types).map(([id,name])=>({id,name}))).input;
  const filterAccount=field($('journal-filters'),'filter-account','Счёт','select').input;
  const filterCategory=field($('journal-filters'),'filter-category','Категория','select',names([...B.categories,...B.incomeCategories].map(c=>c.name))).input;
  options(filterType,Object.entries(B.types).map(([id,name])=>({id,name})),'Все виды');options(filterCategory,names([...B.categories,...B.incomeCategories].map(c=>c.name)),'Все категории');
  let dialogAction=null;
  const closeAction=()=>{$('action-dialog').close();dialogAction=null;};
  const openAction=(title,label,build,action,danger=false)=>{
    $('action-title').textContent=title;$('action-submit').textContent=label;$('action-submit').className=danger?'danger':'primary';
    $('action-body').replaceChildren();$('action-error').textContent='';
    const input=build($('action-body'));dialogAction=action;$('action-dialog').showModal();input?.focus();
  };
  $('action-cancel').addEventListener('click',closeAction);
  $('action-dialog').addEventListener('cancel',()=>{dialogAction=null;});
  $('action-form').addEventListener('submit',async event=>{
    event.preventDefault();$('action-error').textContent='';
    const action=dialogAction;
    try{await mutate(()=>{if(action!==dialogAction)return;action?.();renderAll();closeAction();});}catch(error){$('action-error').textContent=error.message||'Не удалось выполнить действие.';}
  });
  const operationDescription=op=>[B.types[op.type],B.money(op.cents),B.displayDate(op.date),state.participants.find(p=>p.id===op.participant)?.name,op.subcategory||state.debts.find(d=>d.id===op.debt)?.name||state.assets.find(a=>a.id===op.asset)?.name,op.comment].filter(Boolean).join(' · ');
  const editOperation=id=>{
    const original=state.operations.find(op=>op.id===id);if(!original)return;
    if(B.isDivorce(original)){
      openAction('Пересчитать 50%?','Пересчитать',body=>{const plan=B.divisionPlan(state,original.date,original.createdAt);body.append(text('p',`Новая сумма: ${B.money(plan.cents)}. Половина остатков перед этой записью. Все списания записи будут заменены вместе.`));},()=>persist(B.recalculateDivision(state,id)));return;
    }
    let input;
    openAction('Изменить сумму','Сохранить',body=>{
      body.append(text('p',operationDescription(original)));
      if(original.type==='sell')body.append(text('p','Меняется выручка продажи. Себестоимость остаётся '+B.money(original.cost)+'. Прибыль или убыток будут пересчитаны.','hint'));
      if(original.cents%100)body.append(text('p','Исходная дробная сумма сохранена. Новая сумма вводится в целых тенге.','hint'));
      input=field(body,'action-amount',original.type==='sell'?'Выручка от продажи, ₸':'Новая сумма, ₸').input;input.inputMode='numeric';input.value=String(original.cents/100);return input;
    },()=>{const cents=B.amount(input.value);if(cents===null)B.fail('Введите положительную сумму в целых тенге.');persist(B.editAmount(state,id,cents));});
  };
  const deleteOperation=id=>{
    const original=state.operations.find(op=>op.id===id);if(!original)return;
    openAction('Удалить запись?','Удалить',body=>{body.append(text('p',operationDescription(original)),text('p','Будут пересчитаны остатки и все итоги. Восстановления записи в приложении нет.','hint'));},()=>persist(B.removeOperation(state,id)),true);
  };
  const renderHistory=(host,ops,actions=true)=>{
    const target=$(host);target.replaceChildren();
    if(!ops.length){target.append(text('p','Операций за выбранный период нет.','empty-state'));return;}
    const list=el('ol','expense-list');
    for(const op of ops){
      const li=el('li','expense'),top=el('div','expense-top');top.append(text('span',op.subcategory||B.types[op.type],'expense-title'),text('strong',B.money(op.cents),'expense-amount '+(['income','expense'].includes(op.type)?tone(op.cents,op.type):'tone-neutral')));
      const account=state.accounts.find(a=>a.id===op.account)?.name||'',to=state.accounts.find(a=>a.id===op.to)?.name;
      const description=[B.types[op.type],op.category,state.participants.find(p=>p.id===op.participant)?.name,account+(to?' → '+to:''),state.debts.find(d=>d.id===op.debt)?.name,state.assets.find(a=>a.id===op.asset)?.name,state.goals.find(g=>g.id===op.goal)?.name].filter(Boolean).join(' · ');
      li.append(top,text('p',description,'expense-category'));
      const meta=el('div','expense-meta'),time=text('time',B.displayDate(op.date));time.dateTime=op.date;meta.append(time);if(op.priority)meta.append(text('span',op.priority,'badge'));li.append(meta);
      if(op.type==='sell'){const detail=text('p',`Себестоимость: ${B.money(op.cost)} · Результат продажи: `,'hint');detail.append(text('span',B.money(op.cents-op.cost),tone(op.cents-op.cost)));li.append(detail);}
      if(op.comment)li.append(text('p',op.comment,'expense-comment'));
      if(op.division)li.append(text('p',['accounts','assets'].flatMap(kind=>op.division[kind].map(row=>`${state[kind].find(a=>a.id===row.id)?.name}: −${B.money(row.cents)}`)).join(' · '),'hint'));
      if(actions){const tools=el('div','presets operation-actions');tools.append(button(op.division?'Пересчитать 50%':'Изменить сумму',()=>editOperation(op.id)),button('Удалить запись',()=>deleteOperation(op.id),'danger-outline'));li.append(tools);}
      list.append(li);
    }
    target.append(text('p',`Записей: ${ops.length}`,'hint'),list);
  };
  const renderBudgetHistory=()=>{const range=budgetRange.get();if(!range){$('budget-history').replaceChildren();return;}const ops=B.budgetEntries(state.operations).filter(op=>B.inRange(op,range.from,range.to)&&(!budgetParticipant.value||op.participant===budgetParticipant.value));renderHistory('budget-history',ops);$('budget-history').prepend(metrics(B.stats(ops)));};
  const renderJournal=()=>{
    const range=journalRange.get();if(!range){$('journal').replaceChildren();return;}
    const ops=state.operations.filter(op=>B.inRange(op,range.from,range.to)&&(!journalParticipant.value||op.participant===journalParticipant.value)&&(!filterType.value||op.type===filterType.value)&&(!filterAccount.value||op.account===filterAccount.value||op.to===filterAccount.value||op.division?.accounts.some(row=>row.id===filterAccount.value))&&(!filterCategory.value||op.category===filterCategory.value||(op.type==='sell'&&op.cents>op.cost&&filterCategory.value==='Пассивный доход')));
    renderHistory('journal',ops);const flow=B.flow(ops,filterAccount.value),summary=el('div','metrics');summary.append(metric('Поступления',B.money(flow.in),tone(flow.in,'income')),metric('Списания',B.money(flow.out),tone(flow.out,'expense')));$('journal').prepend(summary);
  };
  const renderResources=()=>{
    const balances=B.snapshot(state,B.date()),rows=[];
    state.accounts.forEach(a=>rows.push([a.name,'Счёт',cash(balances.accounts[a.id])]));
    state.debts.forEach(a=>rows.push([a.name,a.direction==='owe'?'Я должен':'Мне должны',B.money(balances.debts[a.id])]));
    state.assets.forEach(a=>rows.push([a.name,'Вложено по себестоимости',B.money(balances.assets[a.id])]));
    $('resources').replaceChildren(displayTable(['Название','Вид','Остаток'],rows));
    entryForm.refreshResources();operationForm.refreshResources();options(goalForm.controls.account.input,state.accounts);options(filterAccount,state.accounts,'Все счета');
  };
  const goalCard=(g,saved,actions=true)=>{
    const p=B.goalProgress(g,saved),card=el('section','panel goal-card');card.append(text('h3',g.name),text('span',p.status,'badge'));
    card.append(text('p',`${B.money(saved)} из ${B.money(g.target)} · ${B.percent(p.percent)}`));
    const progress=el('progress');progress.max=100;progress.value=Math.min(100,p.percent);progress.setAttribute('aria-label','Прогресс цели «'+g.name+'»');card.append(progress,text('p','Осталось: '+B.money(p.remaining),'hint'));
    if(g.deadline)card.append(text('p','Срок: '+B.displayDate(g.deadline),'hint'));
    if(p.monthly!==null)card.append(text('p','Ориентир в месяц: '+B.money(p.monthly),'hint'));
    if(actions){const buttons=el('div','presets');['save','withdraw'].forEach(type=>buttons.append(button(type==='save'?'Пополнить':'Снять',()=>{operationForm.set('type',type);operationForm.update();operationForm.set('goal',g.id);operationForm.syncGoalAccount();chooseView('operations');$('operation-form-host').scrollIntoView({block:'start'});})));card.append(buttons);}
    return card;
  };
  const renderGoals=()=>{const balances=B.snapshot(state,B.date());$('goal-cards').replaceChildren(...state.goals.map(g=>goalCard(g,balances.goals[g.id])));if(!state.goals.length)$('goal-cards').append(text('p','Целей пока нет. Создайте первую цель выше.','empty-state'));};
  const appendSection=(root,title,headers,rows)=>{const block=el('section','panel');block.append(text('h3',title),displayTable(headers,rows));root.append(block);return block;};
  let trendObserver;
  const renderTrend=(root,range,daily,participant)=>{
    const rows=B.trends(state,range.from,range.to,daily,participant);
    const section=el('section','panel trend-panel');
    section.append(text('h3','Динамика денег'),text('p','Доходы и расходы — за каждый интервал, с учётом выбранного участника. Остаток — деньги на всех счетах всего бюджета на конец интервала, включая начальные остатки.','hint'));
    if(!rows.length){section.append(text('p','Период ещё не наступил.','hint'));root.append(section);return;}
    if(range.to>B.date())section.append(text('p','График показан по сегодняшний день. Будущие операции не включены.','hint'));
    if(!rows.some(row=>row.income||row.expense||row.balance))section.append(text('p','Нет доходов, расходов и денежных остатков для отображения.','hint'));
    const series=[{key:'income',label:'Доходы',color:chartColors.income,dash:''},{key:'expense',label:'Расходы',color:chartColors.expense,dash:'8 5'},{key:'balance',label:'Остаток всего бюджета',color:chartColors.balance,dash:'2 5'}];
    const legend=el('ul','trend-legend');
    series.forEach(s=>{const item=el('li'),sample=el('span','trend-sample');sample.style.borderColor=s.color;sample.style.borderTopStyle=s.key==='income'?'solid':s.key==='expense'?'dashed':'dotted';sample.setAttribute('aria-hidden','true');item.append(sample,document.createTextNode(s.label));legend.append(item);});
    const host=el('div','trend-chart');section.append(legend,host);
    const chartMoney=value=>Math.round(value/100).toLocaleString('ru-RU')+' ₸';
    const draw=()=>{
      const width=Math.max(240,host.clientWidth||600),height=300;
      const svgNode=(tag,attrs={},value)=>{const node=document.createElementNS('http://www.w3.org/2000/svg',tag);Object.entries(attrs).forEach(([key,val])=>node.setAttribute(key,String(val)));if(value!==undefined)node.textContent=value;return node;};
      const svg=svgNode('svg',{viewBox:`0 0 ${width} ${height}`,role:'img','aria-label':'Линейный график доходов, расходов и остатка. Точные значения приведены в таблице ниже.'});
      let low=0,high=0;
      rows.forEach(row=>series.forEach(s=>{low=Math.min(low,row[s.key]);high=Math.max(high,row[s.key]);}));
      low=Math.floor(low/100)*100;high=Math.ceil(high/100)*100;
      if(low===high)high=100;
      const ticks=[low,(low+high)/2,high].map(value=>Math.round(value/100)*100);
      const left=Math.max(...ticks.map(value=>chartMoney(value).length))*7+12,right=width-12,top=20,bottom=255;
      const x=index=>rows.length===1?(left+right)/2:left+index/(rows.length-1)*(right-left);
      const y=value=>bottom-(value-low)/(high-low)*(bottom-top);
      [...new Set([...ticks,0])].forEach(value=>{
        svg.append(svgNode('line',{x1:left,x2:right,y1:y(value),y2:y(value),class:value===0?'trend-zero':'trend-grid'}),svgNode('text',{x:left-8,y:y(value)+4,'text-anchor':'end'},chartMoney(value)));
      });
      const labelCount=Math.max(2,Math.floor((right-left)/100)+1);
      const indices=[...new Set(Array.from({length:Math.min(rows.length,labelCount)},(_,i)=>Math.round(i*(rows.length-1)/Math.max(1,Math.min(rows.length,labelCount)-1))))];
      indices.forEach(index=>svg.append(svgNode('text',{x:x(index),y:280,'text-anchor':rows.length===1?'middle':index===0?'start':index===rows.length-1?'end':'middle'},daily?B.displayDate(rows[index].until).slice(0,5):rows[index].key.split('-').reverse().join('.'))));
      series.forEach(s=>{
        svg.append(svgNode('polyline',{points:rows.map((row,index)=>`${x(index)},${y(row[s.key])}`).join(' '),fill:'none',stroke:s.color,'stroke-width':2.5,'stroke-dasharray':s.dash,'stroke-linejoin':'round'}));
        rows.forEach((row,index)=>svg.append(svgNode('circle',{cx:x(index),cy:y(row[s.key]),r:s.key==='income'?4.5:s.key==='expense'?3.5:2.5,fill:s.key==='income'?'var(--panel)':s.color,stroke:s.color,'stroke-width':1.5})));
      });
      host.replaceChildren(svg);
    };
    const table=displayTable(['Период','Доходы','Расходы','Результат','Остаток всего бюджета'],rows.map(row=>[daily?B.displayDate(row.until):`${B.displayDate(row.key===range.from.slice(0,7)?range.from:row.key+'-01')} — ${B.displayDate(row.until)}`,cash(row.income,'income'),cash(row.expense,'expense'),cash(row.result),cash(row.balance)]));
    section.append(table);root.append(section);draw();
    if(typeof ResizeObserver!=='undefined'){trendObserver=new ResizeObserver(draw);trendObserver.observe(host);}
  };
  const change=(current,previous)=>{const delta=current-previous,sign=delta>0?'+':'';return styled(`${sign}${B.money(delta)} · ${previous?sign+B.percent(delta/previous*100):'Нет базы для сравнения'}`,delta);};
  let barGrouping='month',barObserver;
  const renderBars=(root,range,participant)=>{
    const section=el('section','panel bar-panel');
    section.append(text('h3','Доходы и расходы'),text('p','Сравнение за каждый интервал для выбранного участника. Слева — доходы, справа — расходы.','hint'));
    const grouping=field(section,'bar-grouping','Группировка','select',[{id:'month',name:'По месяцам'},{id:'week',name:'По неделям'}]).input;
    grouping.value=barGrouping;
    const output=el('div');section.append(output);root.append(section);
    const update=()=>{
      barObserver?.disconnect();output.replaceChildren();
      const rows=B.groupedDynamics(state.operations,range.from,range.to,barGrouping,participant);
      if(!rows.length){output.append(text('p','Период ещё не наступил.','hint'));return;}
      if(range.to>B.date())output.append(text('p','Диаграмма показана по сегодняшний день. Будущие записи, которые могут входить в другие итоги аналитики, здесь не учитываются.','hint'));
      if(!rows.some(row=>row.income||row.expense))output.append(text('p','За этот период доходов и расходов нет.','hint'));
      const legend=el('ul','bar-legend');
      for(const [key,label] of [['income','Доходы'],['expense','Расходы']]){const item=el('li'),sample=el('span','bar-sample bar-sample-'+key);sample.setAttribute('aria-hidden','true');item.append(sample,document.createTextNode(label));legend.append(item);}
      const host=el('div','bar-chart');host.tabIndex=0;host.setAttribute('role','region');host.setAttribute('aria-label','Диаграмма доходов и расходов. Прокрутка по горизонтали.');
      output.append(legend,text('p','Если все интервалы не помещаются, прокрутите диаграмму и таблицу вправо.','hint'),host);
      const periodLabel=row=>barGrouping==='month'&&!row.partial?new Date(row.from+'T12:00:00').toLocaleDateString('ru-RU',{month:'long',year:'numeric'}):`${B.displayDate(row.from)} — ${B.displayDate(row.to)}${row.partial?' · Неполный период':''}`;
      const draw=()=>{
        const svgNode=(tag,attrs={},value)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);Object.entries(attrs).forEach(([key,val])=>n.setAttribute(key,String(val)));if(value!==undefined)n.textContent=value;return n;};
        const peak=rows.reduce((max,row)=>Math.max(max,row.income,row.expense),0);
        const high=Math.max(100,Math.ceil(peak/100)*100),ticks=[...new Set([0,Math.round(high/200)*100,high])];
        const axisMoney=value=>Math.round(value/100).toLocaleString('ru-RU')+' ₸';
        const left=Math.max(...ticks.map(value=>axisMoney(value).length))*7+14;
        const width=Math.max(host.clientWidth||600,left+rows.length*160+12),top=18,bottom=250,step=(width-left-12)/rows.length;
        const svg=svgNode('svg',{width,height:340,viewBox:`0 0 ${width} 340`,role:'img','aria-label':'Сгруппированная столбчатая диаграмма: доходы слева, расходы справа. Точные суммы в таблице ниже.'});
        const defs=svgNode('defs'),pattern=svgNode('pattern',{id:'bar-expense-pattern',width:7,height:7,patternUnits:'userSpaceOnUse'});
        pattern.append(svgNode('rect',{width:7,height:7,fill:'#36212c'}),svgNode('path',{d:'M-1 1L1 -1M0 7L7 0M6 8L8 6',stroke:chartColors.expense,'stroke-width':2}));defs.append(pattern);svg.append(defs);
        ticks.forEach(value=>{const y=bottom-value/high*(bottom-top);svg.append(svgNode('line',{x1:left,x2:width-12,y1:y,y2:y,class:value===0?'trend-zero':'trend-grid'}),svgNode('text',{x:left-8,y:y+4,'text-anchor':'end'},axisMoney(value)));});
        rows.forEach((row,index)=>{
          const center=left+(index+.5)*step,barWidth=Math.min(34,(step-24)/2);
          for(const [key,offset,fill,color] of [['income',-barWidth-3,chartColors.income,chartColors.income],['expense',3,'url(#bar-expense-pattern)',chartColors.expense]]){
            const height=row[key]/high*(bottom-top),bar=svgNode('rect',{x:center+offset,y:bottom-height,width:barWidth,height,fill,stroke:color,class:'bar-'+key});
            bar.append(svgNode('title',{},`${key==='income'?'Доходы':'Расходы'}: ${B.money(row[key])}. ${periodLabel(row)}`));svg.append(bar);
          }
          const label=svgNode('text',{x:center,y:274,'text-anchor':'middle'});
          const lines=barGrouping==='month'&&!row.partial?[row.from.slice(0,7).split('-').reverse().join('.')]:[B.displayDate(row.from),'— '+B.displayDate(row.to),...(row.partial?['Неполный период']:[])];
          lines.forEach((line,i)=>label.append(svgNode('tspan',{x:center,dy:i?18:0},line)));svg.append(label);
        });
        host.replaceChildren(svg);
      };
      const totals=[B.sum(rows.map(row=>row.income)),B.sum(rows.map(row=>row.expense))];
      output.append(displayTable(['Период','Доходы','Расходы'],[...rows.map(row=>[periodLabel(row),cash(row.income,'income'),cash(row.expense,'expense')]),['Итого',cash(totals[0],'income'),cash(totals[1],'expense')]]));
      draw();if(typeof ResizeObserver!=='undefined'){barObserver=new ResizeObserver(draw);barObserver.observe(host);}
    };
    grouping.addEventListener('change',()=>{barGrouping=grouping.value;update();});update();
  };
  const renderAnalysis=(root,range,previous,title,daily,participant='')=>{
    root.replaceChildren();
    const relevant=state.operations.filter(op=>!participant||op.participant===participant);
    const ops=relevant.filter(op=>B.inRange(op,range.from,range.to)),s=B.stats(ops),p=B.stats(relevant.filter(op=>B.inRange(op,previous.from,previous.to)));
    const scope=participant?state.participants.find(p=>p.id===participant)?.name:'Все участники';
    const heading=el('section','panel');heading.append(text('h2',state.projectName+' · '+title),text('p',scope,'hint'),text('p',`${B.displayDate(range.from)} — ${B.displayDate(range.to)}`,'hint'),metrics(s));
    if(!ops.length)heading.append(text('p','За этот период операций нет.','hint'));
    if(range.to>B.date())heading.append(text('p','Период ещё не завершён.','hint'));
    root.append(heading);
    appendSection(root,'Результаты',['Показатель','Значение'],[
      ['Доля остатка',s.rate===null?'Нет доходов':styled(B.percent(s.rate),s.rate)],['Прибыль от продаж инвестиций',cash(s.profit,'income')],['Убытки от продаж инвестиций',cash(s.loss,'expense')],['Результат с учётом убытков',cash(s.adjusted)]
    ]);
    appendSection(root,`Сравнение с ${B.displayDate(previous.from)} — ${B.displayDate(previous.to)}`,['Показатель','Предыдущий период','Изменение'],[['Доходы',cash(p.income,'income'),change(s.income,p.income)],['Расходы',cash(p.expense,'expense'),change(s.expense,p.expense)]]);
    const entries=B.budgetEntries(ops);
    for(const kind of ['income','expense']){
      const total=kind==='income'?s.income:s.expense,rows=[];
      for(const cat of kind==='income'?B.incomeCategories:B.categories){
        const catEntries=entries.filter(op=>op.type===kind&&op.category===cat.name),catSum=B.sum(catEntries.map(op=>op.cents));
        rows.push([cat.name,cash(catSum,kind),total?B.percent(catSum/total*100):'0%']);
        for(const sub of cat.items){const value=B.sum(catEntries.filter(op=>op.subcategory===sub).map(op=>op.cents));rows.push(['· '+sub,cash(value,kind),total?B.percent(value/total*100):'0%']);}
      }
      appendSection(root,kind==='income'?'Структура доходов':'Структура расходов',['Категория / подкатегория','Сумма','Доля'],rows);
    }
    appendSection(root,'Приоритеты расходов',['Приоритет','Сумма','Доля'],B.priorities.map(priority=>{const value=B.sum(entries.filter(op=>op.type==='expense'&&op.priority===priority).map(op=>op.cents));return [priority,cash(value,'expense'),s.expense?B.percent(value/s.expense*100):'0%'];}));
    if(root.id==='analytics-output'){renderTrend(root,range,daily,participant);renderBars(root,range,participant);}
    else appendSection(root,'Динамика',['Период','Доходы','Расходы','Результат'],B.dynamics(ops,range.from,range.to,daily).map(row=>[daily?B.displayDate(row.key):row.key.split('-').reverse().join('.'),cash(row.income,'income'),cash(row.expense,'expense'),cash(row.result)]));
    const before=B.snapshot(state,range.from,true),after=B.snapshot(state,range.to);
    const accountRows=state.accounts.map(a=>[a.name,cash(before.accounts[a.id]),cash(after.accounts[a.id])]);accountRows.push(['Всего денег',cash(B.sum(Object.values(before.accounts))),cash(B.sum(Object.values(after.accounts)))]);
    appendSection(root,'Денежные остатки всего бюджета',['Счёт','На начало','На конец'],accountRows);
    const holdings=[];
    for(const direction of ['owe','owed']){const items=state.debts.filter(d=>d.direction===direction);holdings.push([direction==='owe'?'Я должен':'Мне должны',B.money(B.sum(items.map(d=>before.debts[d.id]))),B.money(B.sum(items.map(d=>after.debts[d.id])))]);}
    holdings.push(['Инвестиции по себестоимости',B.money(B.sum(Object.values(before.assets))),B.money(B.sum(Object.values(after.assets)))]);
    appendSection(root,'Долги и вложения всего бюджета',['Показатель','На начало','На конец'],holdings);
    const movement=Object.entries(B.types).map(([type,label])=>{const rows=ops.filter(op=>op.type===type),flow=B.flow(rows);return [label,cash(flow.in,'income'),cash(flow.out,'expense')];});const overall=B.flow(ops);movement.push(['Всего без внутренних переводов',cash(overall.in,'income'),cash(overall.out,'expense')]);
    appendSection(root,'Движение денег',['Вид операции','Поступления','Списания'],movement);
  };
  const renderAnalytics=()=>{
    trendObserver?.disconnect();
    barObserver?.disconnect();
    const input=analyticsRange.get();if(!input){$('analytics-output').replaceChildren();return;}
    const dates=state.operations.map(o=>o.date).sort();
    const from=input.from||[dates[0]||B.date(),input.to||B.date()].sort()[0];
    const to=input.to||[dates.at(-1)||B.date(),input.from||B.date()].sort().at(-1);
    if(from>to){$('analytics-output').replaceChildren(text('p','В выбранном периоде нет операций. Укажите обе границы периода.','hint'));return;}
    renderAnalysis($('analytics-output'),{from,to},B.previousRange(from,to),'Аналитика за период',from.slice(0,7)===to.slice(0,7),analyticsParticipant.value);
    const goals=el('section','panel');goals.append(text('h3','Цели · На сегодня'));const snapshot=B.snapshot(state,B.date());
    if(!state.goals.length)goals.append(text('p','Целей пока нет.','hint'));else goals.append(displayTable(['Цель','Накоплено','Целевая сумма','Прогресс'],state.goals.map(g=>[g.name,B.money(snapshot.goals[g.id]),B.money(g.target),B.percent(snapshot.goals[g.id]/g.target*100)])));
    $('analytics-output').append(goals);
  };
  const reportKind=field($('report-controls'),'report-kind','Вид отчёта','select',[{id:'month',name:'Месяц'},{id:'quarter',name:'Квартал'},{id:'year',name:'Год'}]).input;
  const reportYear=field($('report-controls'),'report-year','Год','number').input;reportYear.min='1';reportYear.max='9998';reportYear.step='1';
  const reportPartField=field($('report-controls'),'report-part','Месяц / квартал','select'),reportPart=reportPartField.input;
  const reportParticipant=field($('report-controls'),'report-participant','Участник','select').input;
  const updateReportPart=()=>{
    const today=new Date();let items=[];
    if(reportKind.value==='month')items=Array.from({length:12},(_,i)=>({id:String(i+1),name:new Date(2000,i,1).toLocaleDateString('ru-RU',{month:'long'})}));
    if(reportKind.value==='quarter')items=Array.from({length:4},(_,i)=>({id:String(i+1),name:['I','II','III','IV'][i]+' квартал'}));
    reportPartField.box.hidden=reportKind.value==='year';options(reportPart,items);reportPart.value=String(reportKind.value==='month'?today.getMonth()+1:Math.floor(today.getMonth()/3)+1);
  };
  let reportRevision=0;
  const renderReport=()=>{
    reportRevision++;
    $('messenger-report').hidden=true;
    $('messenger-preview').textContent='';
    $('copy-report-status').textContent='';
    $('manual-report-copy').hidden=true;
    $('report-copy-text').value='';
    $('copy-report').disabled=false;
    $('report-error').textContent='';
    try{const range=B.reportRange(reportKind.value,Number(reportYear.value),reportKind.value==='year'?1:Number(reportPart.value));const title=reportKind.value==='year'?`Отчёт за ${reportYear.value} год`:`Отчёт · ${reportPart.selectedOptions[0]?.textContent||''} ${reportYear.value}`;
      renderAnalysis($('report-output'),range,{from:range.previousFrom,to:range.previousTo},title,reportKind.value==='month',reportParticipant.value);
      if(range.to>B.date())$('report-output').firstChild.append(text('p','Сравнение с полным предыдущим календарным периодом.','hint'));
      const ledger=el('section','panel');ledger.append(text('h3','Операции отчёта'));const host=el('div');host.id='report-operation-list';ledger.append(host);$('report-output').append(ledger);
      renderHistory('report-operation-list',state.operations.filter(op=>B.inRange(op,range.from,range.to)&&(!reportParticipant.value||op.participant===reportParticipant.value)),false);
      if(reportKind.value==='month'){
        $('messenger-preview').textContent=monthlyMessengerReport(B,state,range,reportParticipant.value);
        $('messenger-report').hidden=false;
      }
      return {range,title,participant:reportParticipant.value,daily:reportKind.value==='month'};
    }catch(error){$('report-output').replaceChildren();$('report-error').textContent=error.message;return null;}
  };
  reportKind.value='month';reportYear.value=String(new Date().getFullYear());updateReportPart();
  reportKind.addEventListener('change',()=>{updateReportPart();renderReport();});[reportPart,reportYear,reportParticipant].forEach(n=>n.addEventListener('change',renderReport));
  reportYear.addEventListener('input',renderReport);
  $('copy-report').addEventListener('click',async()=>{
    const content=$('messenger-preview').textContent,revision=reportRevision;
    if(!content||$('messenger-report').hidden)return;
    $('copy-report').disabled=true;
    $('copy-report-status').textContent='';
    $('manual-report-copy').hidden=true;
    try{
      await navigator.clipboard.writeText(content);
      if(revision===reportRevision)$('copy-report-status').textContent='Отчёт скопирован';
    }catch(error){
      if(revision===reportRevision){
        $('copy-report-status').textContent='Не удалось скопировать автоматически. Выделите текст ниже и скопируйте вручную.';
        $('report-copy-text').value=content;
        $('manual-report-copy').hidden=false;
        $('report-copy-text').focus();$('report-copy-text').select();
      }
    }finally{if(revision===reportRevision)$('copy-report').disabled=false;}
  });
  $('print-report').addEventListener('click',()=>{renderReport();if(!$('report-error').textContent)window.print();});
  $('save-pdf').addEventListener('click',()=>{if(renderReport())window.print();});
  $('download-xlsx').addEventListener('click',()=>{
    const report=renderReport();if(!report)return;
    try{
      const sheets=BudgetExport.reportSheets(B,state,report.range,report.participant,report.title,report.daily);
      const blob=new Blob([BudgetExport.xlsx(sheets)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=`budget-${reportYear.value}-${reportKind.value==='year'?'year':reportKind.value==='quarter'?'Q'+reportPart.value:reportPart.value.padStart(2,'0')}.xlsx`;
      document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(error){$('report-error').textContent='Не удалось подготовить XLSX: '+error.message;}
  });
  budgetRange.changed=renderBudgetHistory;journalRange.changed=renderJournal;analyticsRange.changed=renderAnalytics;[filterType,filterAccount,filterCategory].forEach(n=>n.addEventListener('change',renderJournal));
  budgetParticipant.addEventListener('change',renderBudgetHistory);journalParticipant.addEventListener('change',renderJournal);analyticsParticipant.addEventListener('change',renderAnalytics);
  const renderSettings=()=>{
    document.title=state.projectName;$('project-title').textContent=state.projectName;
    $('participant-caption').textContent='ЛИЧНЫЙ БЮДЖЕТ · '+state.participants.find(p=>p.id===state.currentParticipant).name;
    options(currentParticipant,state.participants);currentParticipant.value=state.currentParticipant;
    options(renameForm.controls.participant.input,state.participants);
    $('participant-list').replaceChildren(displayTable(['Участник','Операций'],state.participants.map(p=>[p.name,state.operations.filter(op=>op.participant===p.id).length])));
    for(const control of [budgetParticipant,journalParticipant,analyticsParticipant,reportParticipant])options(control,state.participants,'Все участники');
    $('finish-reset').hidden=!state.resetPending;
  };
  const renderCounters=()=>{
    const counts=B.counters(state),box=metrics(counts);box.prepend(metric('Операций',String(counts.count)));
    $('counter-summary').replaceChildren(box);$('counter-caption').textContent=state.counterSince?'Для всего бюджета · Отсчёт с '+new Date(state.counterSince).toLocaleString('ru-RU'):'Для всего бюджета · За всё время';
  };
  $('reset-counters').addEventListener('click',async()=>{
    try{await mutate(()=>{persist(B.resetCounters(state));renderAll();$('counter-status').textContent='Счётчики обнулены. Записи и календарные итоги сохранены.';});}
    catch(error){$('counter-status').textContent='Не удалось обнулить счётчики: '+error.message;}
  });
  const resetInterface=()=>{
    barGrouping='month';
    [budgetRange,journalRange,analyticsRange].forEach(range=>range.reset());
    [filterType,filterAccount,filterCategory,budgetParticipant,journalParticipant,analyticsParticipant,reportParticipant].forEach(n=>n.value='');
    forms.forEach(f=>f.clear());projectForm.set('projectName',state.projectName);
    reportKind.value='month';reportYear.value=String(new Date().getFullYear());updateReportPart();$('counter-status').textContent='';
  };
  const applyFullReset=()=>{
    assertCurrent();
    try{state=B.resetAll(localStorage);storedBudget=JSON.stringify(state);readable=true;$('storage-error').hidden=true;resetInterface();$('reset-status').textContent='Все данные бюджета удалены.';}
    catch(error){
      if(error.pendingState){state=error.pendingState;storedBudget=JSON.stringify(state);readable=false;resetInterface();renderAll();storageMessage('Очистка не завершена. В настройках нажмите «Завершить очистку». Старые данные не будут импортированы.');}
      throw new Error('Не удалось завершить сброс. '+(error.pendingState?'Нажмите «Завершить очистку» в настройках.':'Данные не изменены. Проверьте доступ к хранилищу.'));
    }
  };
  $('reset-all').addEventListener('click',()=>{
    let confirmation;
    openAction('Сбросить всё?','Удалить все данные',body=>{
      body.append(text('p','Будут удалены все операции, счета, начальные остатки, долги, инвестиции, цели, участники, название проекта и счётчики. Восстановления в приложении нет.'),text('p','Сначала можно выгрузить отчёт; он не заменяет резервную копию.','hint'));
      confirmation=field(body,'reset-confirmation','Введите СБРОСИТЬ').input;return confirmation;
    },()=>{if(confirmation.value.trim()!=='СБРОСИТЬ')B.fail('Для удаления введите СБРОСИТЬ.');applyFullReset();},true);
  });
  $('finish-reset').addEventListener('click',async()=>{
    if(!state.resetPending)return;
    try{await mutate(()=>{applyFullReset();renderAll();});}catch(error){$('reset-status').textContent=error.message;}
  });
  const renderAll=()=>{
    renderSettings();renderCounters();
    const today=B.date();$('month-label').textContent=new Date().toLocaleDateString('ru-RU',{month:'long',year:'numeric'});$('month-summary').replaceChildren(...metrics(B.stats(state.operations.filter(o=>o.date.slice(0,7)===today.slice(0,7)))).children);
    renderResources();renderGoals();renderBudgetHistory();renderJournal();renderAnalytics();renderReport();
  };
  renderAll();let renderedDate=B.date();
  const checkDate=()=>{if(renderedDate!==B.date()){renderedDate=B.date();renderAll();}};
  window.addEventListener('focus',checkDate);window.addEventListener('pageshow',checkDate);setInterval(checkDate,60000);
};

if (typeof document !== "undefined") startBudgetUI(Budget);
