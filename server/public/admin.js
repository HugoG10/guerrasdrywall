(function () {
  document.querySelectorAll('[data-confirm]').forEach((form) => {
    form.addEventListener('submit', (event) => {
      if (!window.confirm(form.getAttribute('data-confirm'))) event.preventDefault();
    });
  });
  document.querySelectorAll('form').forEach((form) => {
    form.addEventListener('submit', (event) => {
      if (event.defaultPrevented) return;
      form.querySelectorAll('button[type="submit"]').forEach((button) => { button.disabled = true; });
    });
  });

  document.querySelectorAll('[data-print]').forEach((button) => {
    button.addEventListener('click', () => window.print());
  });

  document.querySelectorAll('[data-copy]').forEach((button) => {
    button.addEventListener('click', async () => {
      const input = document.getElementById(button.getAttribute('data-copy'));
      if (!input) return;
      input.select();
      try { await navigator.clipboard.writeText(input.value); } catch (error) { input.focus(); }
      button.textContent = 'Copied';
    });
  });

  document.querySelectorAll('[data-height]').forEach((bar) => {
    bar.style.height = `${bar.getAttribute('data-height')}%`;
  });

  const customer = document.getElementById('customer_id');
  if (customer) {
    customer.addEventListener('change', async () => {
      const response = await fetch(`/admin/customers/${customer.value}/job-sites`, { headers: { Accept: 'application/json' } });
      if (!response.ok) return;
      const data = await response.json();
      fillSelect('job_site_id', data.jobSites, (site) => site.label || site.line1, 'Billing address');
      fillSelect('estimate_id', data.estimates, (row) => `${row.number} ${row.project_name || ''}`.trim(), 'None');
      fillSelect('parent_invoice_id', data.invoices, (row) => row.number, 'None');
    });
  }

  function fillSelect(id, rows, label, blank) {
    const select = document.getElementById(id);
    if (!select) return;
    const current = select.value;
    select.replaceChildren();
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = blank;
    select.append(empty);
    rows.forEach((row) => {
      const option = document.createElement('option');
      option.value = row.id;
      option.textContent = label(row);
      select.append(option);
    });
    select.value = current;
  }

  const editor = document.querySelector('[data-line-editor]');
  if (!editor) return;
  const tbody = editor.querySelector('tbody');
  const catalog = JSON.parse(document.getElementById('catalog-data').textContent || '[]');
  const existing = JSON.parse(document.getElementById('items-data').textContent || '[]');
  const scheduleBody = document.querySelector('[data-schedule] tbody');
  const existingSchedule = JSON.parse(document.getElementById('schedule-data') ? document.getElementById('schedule-data').textContent : '[]');
  const units = [
    ['sq_ft', 'sq ft'], ['lin_ft', 'lin ft'], ['sheet', 'sheets'], ['hour', 'hours'],
    ['day', 'days'], ['flat', 'flat rate'], ['each', 'each'],
  ];

  function money(cents) {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format((Number(cents) || 0) / 100);
  }

  function iconButton(action, label, paths) {
    const danger = action === 'remove' || action === 'remove-schedule' ? ' is-remove' : '';
    return `<button type="button" class="icon-btn${danger}" data-action="${action}" aria-label="${label}" title="${label}"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">${paths}</svg></button>`;
  }

  const icons = {
    up: '<path d="M8 12.5V3.5M4.5 7 8 3.5 11.5 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
    down: '<path d="M8 3.5v9M4.5 9 8 12.5 11.5 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
    copy: '<rect x="5.5" y="5.5" width="7" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1H5.5" fill="none" stroke="currentColor" stroke-width="1.5"/>',
    remove: '<path d="M3.5 4.5h9M6.5 4.5V3.2h3V4.5M4.5 4.5l.4 8.2h6.2l.4-8.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  };

  function row(item) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input name="line_name" value="" required><input name="line_description" placeholder="Description"></td>
      <td><input name="line_qty" inputmode="decimal" value="1"></td>
      <td><select name="line_unit"></select></td>
      <td><input name="line_price" inputmode="decimal" value=""></td>
      <td class="line-amount"></td>
      <td><label class="check"><input type="checkbox" name="line_taxable"> Tax</label>
        <label class="check"><input type="checkbox" name="line_costs"> Show costs</label></td>
      <td><input name="line_labor" placeholder="Labor" inputmode="decimal"><input name="line_material" placeholder="Material" inputmode="decimal"></td>
      <td class="row-actions no-print">
        ${iconButton('up', 'Move up', icons.up)}
        ${iconButton('down', 'Move down', icons.down)}
        ${iconButton('duplicate', 'Duplicate line', icons.copy)}
        ${iconButton('remove', 'Remove line', icons.remove)}
      </td>`;
    tr.querySelector('[name="line_name"]').value = item.name || '';
    tr.querySelector('[name="line_description"]').value = item.description || '';
    tr.querySelector('[name="line_qty"]').value = item.quantity || '1';
    tr.querySelector('[name="line_price"]').value = item.unitPrice || '';
    tr.querySelector('[name="line_labor"]').value = item.laborCost || '';
    tr.querySelector('[name="line_material"]').value = item.materialCost || '';
    tr.querySelector('[name="line_taxable"]').checked = Boolean(item.taxable);
    tr.querySelector('[name="line_costs"]').checked = Boolean(item.showCosts);
    tr.dataset.serviceId = item.serviceId || '';
    tr.dataset.kind = item.kind || 'item';
    const select = tr.querySelector('[name="line_unit"]');
    units.forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      select.append(option);
    });
    select.value = item.unit || 'flat';
    if (tr.dataset.kind === 'deduction') tr.querySelector('[name="line_name"]').placeholder = 'Deduction';
    return tr;
  }

  function readRow(tr) {
    return {
      serviceId: tr.dataset.serviceId || '',
      kind: tr.dataset.kind || 'item',
      name: tr.querySelector('[name="line_name"]').value,
      description: tr.querySelector('[name="line_description"]').value,
      quantity: tr.querySelector('[name="line_qty"]').value,
      unit: tr.querySelector('[name="line_unit"]').value,
      unitPrice: tr.querySelector('[name="line_price"]').value,
      taxable: tr.querySelector('[name="line_taxable"]').checked,
      showCosts: tr.querySelector('[name="line_costs"]').checked,
      laborCost: tr.querySelector('[name="line_labor"]').value,
      materialCost: tr.querySelector('[name="line_material"]').value,
    };
  }

  function add(item, before) {
    const tr = row(item || {});
    if (before) tbody.insertBefore(tr, before);
    else tbody.append(tr);
    recalc();
  }

  function scheduleRow(item) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input name="sched_label"></td><td><input name="sched_percent" inputmode="decimal" placeholder="%"></td><td><input name="sched_amount" inputmode="decimal" placeholder="Amount"></td><td class="row-actions">${iconButton('remove-schedule', 'Remove row', icons.remove)}</td>`;
    tr.querySelector('[name="sched_label"]').value = item.label || '';
    tr.querySelector('[name="sched_percent"]').value = item.percent || '';
    tr.querySelector('[name="sched_amount"]').value = item.amount || '';
    return tr;
  }

  (existing.length ? existing : [{}]).forEach((item) => add(item));
  if (scheduleBody) existingSchedule.forEach((item) => scheduleBody.append(scheduleRow(item)));

  editor.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const tr = button.closest('tr');
    if (button.dataset.action === 'remove' && tr) tr.remove();
    if (button.dataset.action === 'duplicate' && tr) add(readRow(tr), tr.nextElementSibling);
    if (button.dataset.action === 'up' && tr && tr.previousElementSibling) tbody.insertBefore(tr, tr.previousElementSibling);
    if (button.dataset.action === 'down' && tr && tr.nextElementSibling) tbody.insertBefore(tr.nextElementSibling, tr);
    if (!tbody.children.length) add({});
    recalc();
  });
  editor.addEventListener('input', recalc);
  document.getElementById('add-line').addEventListener('click', () => add({ kind: 'item' }));
  document.getElementById('add-deduction').addEventListener('click', () => add({ kind: 'deduction', name: 'Less previous billing', quantity: '1', unit: 'flat' }));
  document.getElementById('add-service').addEventListener('click', () => {
    const service = catalog.find((item) => String(item.id) === document.getElementById('service-picker').value);
    if (!service) return;
    add({
      serviceId: service.id,
      name: service.name,
      description: service.description || '',
      quantity: '1',
      unit: service.unit,
      unitPrice: service.unit_price_cents == null ? '' : (service.unit_price_cents / 100).toFixed(2),
      taxable: service.taxable,
      kind: 'item',
    });
  });
  const addSchedule = document.getElementById('add-schedule');
  if (addSchedule && scheduleBody) addSchedule.addEventListener('click', () => scheduleBody.append(scheduleRow({})));
  const schedule = document.querySelector('[data-schedule]');
  if (schedule) schedule.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action="remove-schedule"]');
    if (button) button.closest('tr').remove();
  });

  editor.closest('form').addEventListener('submit', () => {
    const items = [...tbody.querySelectorAll('tr')].map(readRow).filter((item) => item.name || item.unitPrice);
    document.getElementById('items-json').value = JSON.stringify(items);
    if (scheduleBody) {
      const scheduleRows = [...scheduleBody.querySelectorAll('tr')].map((tr) => ({
        label: tr.querySelector('[name="sched_label"]').value,
        percent: tr.querySelector('[name="sched_percent"]').value,
        amount: tr.querySelector('[name="sched_amount"]').value,
      })).filter((row) => row.label || row.percent || row.amount);
      document.getElementById('schedule-json').value = JSON.stringify(scheduleRows);
    }
  });

  function recalc() {
    let subtotal = 0;
    [...tbody.querySelectorAll('tr')].forEach((tr) => {
      const qty = Number(tr.querySelector('[name="line_qty"]').value) || 0;
      const price = Number(String(tr.querySelector('[name="line_price"]').value).replace(/[$,]/g, '')) || 0;
      const signed = tr.dataset.kind === 'deduction' ? -Math.abs(price) : price;
      const amount = Math.round(qty * signed * 100);
      subtotal += amount;
      tr.querySelector('.line-amount').textContent = money(amount);
    });
    const output = document.getElementById('draft-total');
    if (output) output.textContent = money(subtotal);
  }
  recalc();
})();
