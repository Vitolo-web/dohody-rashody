"use strict";

(() => {
  const STORAGE_KEY = "viktor-expenses-v1";
  const priorities = ["Обязательные", "Необходимые", "Дополнительные", "Необязательные", "Развивающие"];
  const categories = [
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
  const $ = (id) => document.getElementById(id);
  const form = $("expense-form");
  const fields = ["amount", "category", "subcategory", "priority", "date"];
  let expenses = [];
  let storageReadable = true;
  const moneyFormat = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (cents) => moneyFormat.format(cents / 100);
  const localDate = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const validDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
    const date = new Date(`${value}T12:00:00`);
    return Number.isFinite(date.getTime()) && localDate(date) === value;
  };
  const parseAmount = (value) => {
    const normalized = value.trim().replace(",", ".");
    if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
    const [whole, fraction = ""] = normalized.split(".");
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
  };
  const sum = (records) => records.reduce((total, expense) => total + expense.cents, 0);
  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const setOptions = (element, placeholder, values) => {
    element.replaceChildren(new Option(placeholder, ""), ...values.map((value) => new Option(value, value)));
  };
  setOptions($("category"), "Выберите категорию", categories.map((category) => category.name));
  setOptions($("subcategory"), "Сначала выберите категорию", []);
  setOptions($("priority"), "Выберите приоритет", priorities);
  $("date").value = localDate();

  const showStorageError = (message) => {
    $("storage-error").textContent = message;
    $("storage-error").hidden = false;
  };
  const validRecord = (record) => {
    if (!record || typeof record !== "object") return false;
    const category = categories.find((item) => item.name === record.category);
    return Number.isSafeInteger(record.cents) && record.cents > 0 &&
      category?.items.includes(record.subcategory) && priorities.includes(record.priority) &&
      typeof record.date === "string" && validDate(record.date) && typeof record.comment === "string";
  };
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved !== null) {
      const data = JSON.parse(saved);
      if (!Array.isArray(data) || !data.every(validRecord) || !Number.isSafeInteger(sum(data))) throw new Error("Invalid data");
      expenses = data;
    }
  } catch {
    storageReadable = false;
    showStorageError("Не удалось прочитать сохранённые расходы. Добавление приостановлено, чтобы не перезаписать данные. Проверьте доступ к хранилищу браузера и обновите страницу.");
  }

  const clearError = (id) => {
    $(`${id}-error`).textContent = "";
    $(id).removeAttribute("aria-invalid");
  };
  fields.forEach((id) => $(id).addEventListener("input", () => { clearError(id); $("save-status").textContent = ""; }));
  $("category").addEventListener("change", () => {
    const category = categories.find((item) => item.name === $("category").value);
    setOptions($("subcategory"), category ? "Выберите подкатегорию" : "Сначала выберите категорию", category?.items || []);
    $("subcategory").disabled = !category;
    $("priority").value = "";
    clearError("subcategory");
    clearError("priority");
  });
  $("subcategory").addEventListener("change", () => {
    const category = categories.find((item) => item.name === $("category").value);
    $("priority").value = category && category.items.includes($("subcategory").value)
      ? priorities[category.name === "Продукты и питание" && ["Кафе", "Рестораны", "Доставка еды"].includes($("subcategory").value) ? 2 : category.priority]
      : "";
    clearError("priority");
  });

  const render = () => {
    const today = new Date();
    const month = localDate(today).slice(0, 7);
    $("month-label").textContent = today.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
    $("month-total").textContent = money(sum(expenses.filter((expense) => expense.date.slice(0, 7) === month)));
    const from = $("from-date").value;
    const to = $("to-date").value;
    const invalidRange = (from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to);
    $("range-error").textContent = invalidRange ? "Укажите корректный период: начало не позже конца." : "";
    const visible = invalidRange ? [] : expenses.filter((expense) => (!from || expense.date >= from) && (!to || expense.date <= to));
    $("record-count").textContent = `Записей: ${visible.length}`;
    $("period-summary").hidden = !(from || to) || Boolean(invalidRange);
    $("period-total").textContent = money(sum(visible));
    $("expense-list").replaceChildren();
    $("empty-state").hidden = visible.length > 0 || Boolean(invalidRange);
    $("empty-state").replaceChildren(
      make("span", "", expenses.length ? "За выбранный период расходов нет." : "Пока нет расходов."),
      make("br"), make("span", "", expenses.length ? "Выберите другой период или добавьте трату." : "Добавьте первую трату в форме выше.")
    );
    // The persisted array is newest first; expense dates do not affect this order.
    visible.forEach((expense) => {
      const row = make("li", "expense");
      const top = make("div", "expense-top");
      top.append(make("span", "expense-title", expense.subcategory), make("span", "expense-amount", money(expense.cents)));
      const meta = make("div", "expense-meta");
      const time = make("time", "", expense.date.split("-").reverse().join("."));
      time.dateTime = expense.date;
      meta.append(make("span", "badge", expense.priority), time);
      row.append(top, make("p", "expense-category", expense.category), meta);
      if (expense.comment) row.append(make("p", "expense-comment", expense.comment));
      $("expense-list").append(row);
    });
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    $("save-status").textContent = "";
    fields.forEach(clearError);
    const cents = parseAmount($("amount").value);
    const category = categories.find((item) => item.name === $("category").value);
    const errors = {};
    if (cents === null) errors.amount = "Введите сумму больше нуля, не более двух знаков после запятой.";
    else if (!Number.isSafeInteger(sum(expenses) + cents)) errors.amount = "Сумма слишком велика для точного расчёта.";
    if (!category) errors.category = "Выберите категорию.";
    if (!category?.items.includes($("subcategory").value)) errors.subcategory = "Выберите подкатегорию.";
    if (!priorities.includes($("priority").value)) errors.priority = "Выберите приоритет.";
    if (!validDate($("date").value)) errors.date = "Укажите корректную дату.";
    Object.entries(errors).forEach(([id, message]) => {
      $(`${id}-error`).textContent = message;
      $(id).setAttribute("aria-invalid", "true");
    });
    if (Object.keys(errors).length) { $(Object.keys(errors)[0]).focus(); return; }
    if (!storageReadable) { $("storage-error").scrollIntoView({ block: "center" }); return; }
    const expense = { cents, category: category.name, subcategory: $("subcategory").value, priority: $("priority").value, date: $("date").value, comment: $("comment").value.trim() };
    const next = [expense, ...expenses];
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      showStorageError("Не удалось сохранить расход. Проверьте доступ и свободное место в хранилище браузера. Поля сохранены в форме — попробуйте ещё раз.");
      return;
    }
    expenses = next;
    $("storage-error").hidden = true;
    form.reset();
    $("date").value = localDate();
    setOptions($("subcategory"), "Сначала выберите категорию", []);
    $("subcategory").disabled = true;
    render();
    $("save-status").textContent = "Расход сохранён.";
    $("amount").focus();
  });

  document.querySelectorAll("[data-period]").forEach((button) => button.addEventListener("click", () => {
    const period = button.dataset.period;
    const end = new Date();
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    if (period === "month") start.setDate(1);
    else if (period !== "all") start.setDate(start.getDate() - Number(period) + 1);
    $("from-date").value = period === "all" ? "" : localDate(start);
    $("to-date").value = period === "all" ? "" : localDate(end);
    document.querySelectorAll("[data-period]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
    render();
  }));
  ["from-date", "to-date"].forEach((id) => $(id).addEventListener("change", () => {
    document.querySelectorAll("[data-period]").forEach((button) => button.setAttribute("aria-pressed", "false"));
    render();
  }));
  window.addEventListener("pageshow", render);
  window.addEventListener("focus", render);
  // Refresh the current month while the page remains open across midnight.
  setInterval(render, 60000);
  render();
})();
