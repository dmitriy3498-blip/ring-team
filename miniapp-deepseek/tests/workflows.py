"""Browser regression checks against dist; all API calls use in-memory fixtures.

Run after npm run build: python3 tests/workflows.py
Requires Python playwright and Chromium (CHROMIUM_PATH overrides its location).
"""
import json
import mimetypes
import os
import shutil
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / 'dist'
LINK = {'code': 'demo', 'title': 'Alpha', 'kind': 'static', 'pinned': False,
        'device_limit': 5, 'devices_count': 2, 'keys': [], 'blocked_hwids': [], 'devices': {},
        'created_at': 100, 'user': {'shortUuid': 'demo', 'username': 'Personal', 'daysLeft': 24,
        'userStatus': 'ACTIVE', 'expiresAt': None, 'trafficUsed': 1024, 'trafficLimit': 4096}}
SECOND = {**LINK, 'code': 'work', 'title': 'Work', 'kind': 'proxy', 'created_at': 200}
SETTINGS = {'sort': 'old', 'notifications': {'news': True, 'devices': True},
            'proxy': {'mode': 'none', 'label': 'Без прокси', 'has_password': False},
            'device': {'configured': False, 'label': 'По умолчанию', 'presets': []},
            'emulation_modes': [], 'crypt5_servers': [], 'shared_proxies': [],
            'api_key': '', 'newsnotify': True, 'devnotify': True, 'captcha_passed': True,
            'json_mode': 'auto'}
PARSER = {'enabled': False, 'interval_h': 6, 'check_type': 'tcp', 'prefix': '',
          'status_on': False, 'status_name': '', 'gh_url': '', 'gh_token_set': False,
          'last_run': None, 'last_report': '', 'next_run': None, 'sources': [],
          'source_limit': 10, 'privileged': True, 'max_keys': 100, 'intervals': [6, 12, 24],
          'check_types': ['tcp'], 'subscription': None, 'status': None}
FIXTURES = {'check-access': {'has_access': True},
            'admin/stats': {'total_users': 128, 'total_links': 345, 'admin_ids': [123456789]},
            'admin/users': {'users': [{'user_id': 123456789, 'username': 'alex', 'links_count': 2}]},
            'links': {'total': 2, 'items': [LINK, SECOND]}, 'links/demo': LINK, 'links/work': SECOND,
            'settings': SETTINGS, 'stats': {'links_count': 2, 'active_subscriptions': 2,
            'total_traffic_used': 1024, 'total_traffic_limit': 4096, 'total_devices': 4},
            'parser': PARSER, 'parser/run': {'ok': True, 'started': True},
            'encrypt': {'ok': True, 'version': 'crypt5', 'link': 'happ://crypt5/test'},
            'decrypt': {'ok': True, 'version': 'crypt5', 'result': 'https://example.test/sub'},
            'modem': {'enabled': False, 'checks_done': 0, 'checks_ok': 0,
            'devices_online': 0, 'last_seen': None, 'available': False}, 'apps': {'apps': []}}
errors, unexpected, requests = [], [], []
held = {}
save_fails = False


def route(request):
    global save_fails
    url = urlsplit(request.request.url)
    if url.path.startswith('/api/miniapp/'):
        key = url.path.removeprefix('/api/miniapp/')
        method = request.request.method
        body = request.request.post_data_json if method == 'POST' else None
        requests.append((key, method, body))
        if key not in FIXTURES:
            unexpected.append(key)
        if key == 'links/demo' and method == 'POST':
            if save_fails:
                request.fulfill(status=500, json={'error': 'Ошибка сохранения'})
                return
            LINK.update(body)
        if key in held:
            held[key] = request
            return
        request.fulfill(status=200, json=FIXTURES.get(key, {}))
    elif url.hostname == 'miniapp.test':
        asset = url.path.removeprefix('/miniapp-dev/').lstrip('/')
        file = DIST / (asset or 'index.html')
        if not file.is_file():
            unexpected.append(asset)
            request.fulfill(status=404, body='Missing asset')
        else:
            request.fulfill(path=str(file), content_type=mimetypes.guess_type(str(file))[0] or 'application/octet-stream')
    else:
        request.fulfill(status=200, body='')


with sync_playwright() as p:
    executable = os.environ.get('CHROMIUM_PATH') or shutil.which('chromium')
    browser = p.chromium.launch(headless=True, executable_path=executable, args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, reduced_motion='reduce')
    page.set_default_timeout(10000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/*', route)
    page.add_init_script("""window.Telegram={WebApp:{initData:'test',initDataUnsafe:{user:{id:123456789,first_name:'Alex'}},
      ready(){},expand(){},BackButton:{show(){window.backVisible=true},hide(){window.backVisible=false},
      onClick(fn){window.backHandler=fn},offClick(fn){if(window.backHandler===fn)window.backHandler=null}},
      enableClosingConfirmation(){window.closeConfirmation=true},disableClosingConfirmation(){window.closeConfirmation=false}}};""")
    page.goto('https://miniapp.test/miniapp-dev/', wait_until='networkidle')

    def nav(label):
        page.locator('.ring-nav-item:visible').filter(has_text=label).click()

    def cards():
        return page.locator('.links-card')

    search = page.get_by_role('textbox', name='Поиск по названию, коду или пользователю')
    sort = page.get_by_role('combobox', name='Порядок подписок')
    expect(cards()).to_have_count(2)
    expect(sort).to_have_value('Сначала старые')
    expect(cards().first).to_contain_text('Alpha')
    sort.click()
    page.get_by_role('option', name='Сначала новые', exact=True).click()
    expect(cards().first).to_contain_text('Work')
    search.fill('Work')
    expect(cards()).to_have_count(1)
    cards().first.get_by_role('button', name='Настроить', exact=True).click()
    expect(page.locator('.edit-savebar')).to_have_count(0)
    expect(page.get_by_role('textbox', name='Название подписки')).to_have_value('Work')
    page.get_by_role('button', name='Назад', exact=True).click()
    expect(search).to_have_value('Work')
    expect(sort).to_have_value('Сначала новые')
    page.get_by_role('button', name='Сбросить фильтры', exact=True).first.click()
    expect(cards()).to_have_count(2)

    # Selection survives filtering; hidden selections are counted, never silently lost.
    page.get_by_role('button', name='Выбрать несколько').click()
    page.get_by_role('checkbox', name='Выбрать Alpha').click()
    search.fill('Work')
    expect(page.locator('.links-bulkbar')).to_contain_text('Выбрано: 1')
    expect(page.locator('.links-bulkbar')).to_contain_text('На экране: 0 из 1')
    page.locator('.links-bulkbar').get_by_role('button', name='Все', exact=True).click()
    expect(page.locator('.links-bulkbar')).to_contain_text('Выбрано: 2')
    page.get_by_role('button', name='Выйти из выбора').click()
    page.get_by_role('button', name='Сбросить фильтры', exact=True).first.click()

    # Every exit from a dirty editor must preserve the draft until explicitly discarded.
    cards().filter(has_text='Alpha').get_by_role('button', name='Настроить', exact=True).click()
    title = page.get_by_role('textbox', name='Название подписки')
    title.fill('Draft')
    expect(page.locator('.edit-savebar')).to_be_visible()
    page.wait_for_function('window.closeConfirmation === true')
    for exit_action in [lambda: nav('Профиль'),
                        lambda: page.get_by_role('button', name='Ring Encrypt — главная').click(),
                        lambda: page.evaluate('window.backHandler()')]:
        exit_action()
        expect(page.get_by_role('dialog')).to_be_visible()
        page.get_by_role('button', name='Продолжить редактирование').click()
        expect(title).to_have_value('Draft')
    nav('Профиль')
    page.get_by_role('button', name='Выйти без сохранения').click()
    expect(page.locator('.settings-page')).to_be_visible()
    page.wait_for_function('window.closeConfirmation === false')
    nav('Ссылки')
    cards().filter(has_text='Alpha').get_by_role('button', name='Настроить', exact=True).click()
    expect(title).to_have_value('Alpha')
    title.fill('Saved title')
    save_fails = True
    page.get_by_role('button', name='Сохранить', exact=True).click()
    expect(page.locator('.edit-page')).to_contain_text('Ошибка сохранения')
    expect(title).to_have_value('Saved title')
    expect(page.locator('.edit-savebar')).to_be_visible()
    save_fails = False
    held['links/demo'] = None
    page.get_by_role('button', name='Сохранить', exact=True).click()
    expect(page.locator('.edit-page')).to_have_attribute('inert', '')
    nav('Парсер')
    expect(page.locator('.edit-page')).to_be_visible()
    pending = held.pop('links/demo')
    assert pending is not None
    pending.fulfill(status=200, json=LINK)
    expect(page.locator('.edit-savebar')).to_have_count(0)
    expect(title).to_have_value('Saved title')
    assert any(key == 'links/demo' and body and body['title'] == 'Saved title' for key, method, body in requests)
    title.fill('Discard me')
    page.locator('.edit-savebar').get_by_role('button', name='Сбросить', exact=True).click()
    page.get_by_role('dialog').get_by_role('button', name='Сбросить', exact=True).click()
    expect(title).to_have_value('Saved title')
    expect(page.locator('.edit-savebar')).to_have_count(0)

    # Formats stay visible, busy requests lock their inputs, edited input invalidates output.
    nav('Шифровка')
    page.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{readText:async()=> 'happ://crypt5/test'}})")
    page.get_by_role('button', name='Вставить', exact=True).click()
    expect(page.get_by_role('button', name='Дешифровка', exact=True)).to_have_attribute('aria-pressed', 'true')
    source = page.get_by_role('textbox', name='Ссылка подписки', exact=True)
    expect(source).to_have_value('happ://crypt5/test')
    page.get_by_role('button', name='Расшифровать', exact=True).click()
    expect(page.locator('.crypt-result')).to_contain_text('https://example.test/sub')
    source.fill('https://example.test/changed')
    expect(page.locator('.crypt-result')).to_have_count(0)
    page.get_by_role('button', name='Очистить', exact=True).click()
    expect(source).to_have_value('')
    page.get_by_role('group', name='Действие', exact=True).get_by_role('button', name='Шифровка', exact=True).click()
    source = page.get_by_role('textbox', name='Ссылка или текст', exact=True)
    source.fill('https://example.test/sub')
    held['encrypt'] = None
    page.get_by_role('button', name='Зашифровать', exact=True).click()
    expect(source).to_be_disabled()
    expect(page.get_by_role('button', name='Дешифровка', exact=True)).to_be_disabled()
    expect(page.get_by_role('button', name='incy', exact=True)).to_be_disabled()
    pending = held.pop('encrypt')
    assert pending is not None
    pending.fulfill(status=200, json=FIXTURES['encrypt'])
    expect(page.locator('.crypt-result')).to_be_visible()
    page.get_by_role('button', name='incy', exact=True).click()
    expect(page.locator('.crypt-result')).to_have_count(0)

    # Parser actions remain accessible on every tab, with the correct empty-state behavior.
    nav('Парсер')
    expect(page.get_by_role('button', name='Проверить сейчас', exact=True)).to_be_disabled()
    page.get_by_role('button', name='GitHub', exact=True).click()
    page.locator('.parser-primary-actions').get_by_role('button', name='Добавить источник', exact=True).click()
    expect(page.get_by_role('dialog')).to_be_visible()
    page.keyboard.press('Escape')
    PARSER['sources'] = [{'id': 'source', 'url': 'https://example.test/sub'}]
    page.get_by_role('button', name='Обновить состояние парсера').click()
    expect(page.get_by_role('button', name='Проверить сейчас', exact=True)).to_be_enabled()
    page.get_by_role('button', name='Проверить сейчас', exact=True).click()
    expect(page.locator('.parser-page')).to_contain_text('Проверка запущена')
    assert any(key == 'parser/run' and method == 'POST' for key, method, body in requests)

    for width in (320, 390, 768, 1440):
        page.set_viewport_size({'width': width, 'height': 844})
        for label, selector in [('Ссылки', '.links-page'), ('Шифровка', '.encrypt-page'),
                                ('Парсер', '.parser-page'), ('Профиль', '.settings-page'), ('Админ', '.admin-page')]:
            nav(label)
            expect(page.locator(selector)).to_be_visible()
            assert page.evaluate('document.documentElement.scrollWidth') <= width, (label, width)
        nav('Ссылки')
        page.get_by_role('button', name='Выбрать несколько').click()
        expect(page.locator('.links-bulkbar')).to_be_visible()
        bounds = page.locator('.links-bulkbar').bounding_box()
        assert bounds['x'] >= 0 and bounds['x'] + bounds['width'] <= width + 1
        assert page.evaluate('document.documentElement.scrollWidth') <= width
        page.get_by_role('button', name='Выйти из выбора').click()
        page.get_by_role('button', name='Создать подписку', exact=True).click()
        expect(page.get_by_role('dialog')).to_be_visible()
        page.keyboard.press('Escape')
    assert not unexpected, unexpected
    assert not errors, errors
    browser.close()
    print('PASS: search/sort retention, selection, dirty exits, Telegram back, save failure/retry, reset, clipboard, busy inputs, parser actions, four viewport sizes.')
