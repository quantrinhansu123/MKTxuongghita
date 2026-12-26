"""Exercise real DOM scrolling against a local Facebook-shaped fixture.

No Facebook requests, credentials, or database writes. Includes shortcut links,
an independently scrolling card, and dynamically appended/vanity result links.
"""
from pathlib import Path

from playwright.sync_api import sync_playwright


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 1200, 'height': 800})
    page.set_content('''
      <style>
        html,body { margin:0; height:100%; overflow:hidden; }
        aside { position:fixed; left:0; width:200px; height:300px; overflow:auto; }
        main { position:fixed; left:220px; right:0; top:0; bottom:0; }
        #results { height:300px; overflow-y:auto; width:700px; }
        article { height:230px; }
        .description { height:150px; overflow:auto; }
      </style>
      <aside><a href="/groups/1234567890007/">Shortcut 7</a>
        <a href="/groups/1234567890008/">Shortcut 8</a>
        <a href="/groups/1234567890009/">Shortcut 9</a></aside>
      <main role="main"><div id="results">
        <article role="article"><div class="description"><a href="/groups/1234567890001/">Group 1</a>
          <div style="height:600px">A long internally scrolling description</div></div></article>
        <article role="article"><a href="/groups/1234567890002/">Group 2</a></article>
        <article role="article"><a href="/groups/1234567890003/">Group 3</a></article>
      </div></main>
      <script type="application/json">{"data":{"__typename":"Group","id":"1234567890006","url":"https://www.facebook.com/groups/extra-six/"}}</script>
    ''')
    page.evaluate('''() => {
      const scroller = document.querySelector('#results');
      let appended = false;
      scroller.addEventListener('scroll', () => {
        if (appended || scroller.scrollTop < 100) return;
        appended = true;
        for (const number of [4,5,6]) {
          const row = document.createElement('article'); row.setAttribute('role','article');
          const link = document.createElement('a');
          link.href = number === 6 ? '/groups/extra-six/' : `/groups/${1234567890000+number}/`;
          link.textContent = `Group ${number}`; row.append(link); scroller.append(row);
        }
      });
    }''')
    page.add_script_tag(path=str(Path('browser-extension/facebook-group-search.js').resolve()))
    result = page.evaluate('''async () => HimotoFacebookGroupSearch.collect(3, {
      pageUrl: () => 'https://www.facebook.com/search/groups/?q=Grab',
      filters: { exclude_ids: ['1234567890001','1234567890002','1234567890003'] }
    })''')
    assert [group['id'] for group in result['groups']] == ['1234567890004', '1234567890005', '1234567890006'], result
    assert result['scanned_count'] == 6, result
    assert result['diagnostics']['scroll_moves'] >= 1, result
    assert page.locator('.description').evaluate('(e) => e.scrollTop') == 0
    assert page.locator('aside').evaluate('(e) => e.scrollTop') == 0
    print('PASS: real scroll events loaded 3 new groups beyond the first 3 saved groups; ignored sidebar shortcuts and inner-card scrolling; resolved a visible vanity link from Group JSON.')
    browser.close()
