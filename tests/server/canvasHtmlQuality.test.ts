import { describe, expect, it } from 'vitest';
import { requiresInteractiveHtml, verifyInteractiveHtml } from '../../modules/artifacts/htmlQualityGate.ts';

describe('Canvas / HTML interactive quality gate', () => {
  it('detects topics that require interactive HTML controls', () => {
    expect(requiresInteractiveHtml('Prosty kalkulator opłacalności fotowoltaiki')).toBe(true);
    expect(requiresInteractiveHtml('Interaktywny dashboard budżetu domowego')).toBe(true);
    expect(requiresInteractiveHtml('Podsumowanie historyczne 1918-1939')).toBe(false);
  });

  it('rejects a static report without inputs/buttons for a calculator request', () => {
    const staticHtml = `<!DOCTYPE html><html><head><title>Raport PV</title></head><body>
      <h1>Kalkulator opłacalności fotowoltaiki</h1>
      <div class="kpi">6.5 kWp</div>
      <table><tr><th>Rok</th><th>Zysk</th></tr><tr><td>1</td><td>3200 zł</td></tr></table>
      <p>Statyczny raport bez żadnych kontrolek użytkownika i bez skryptu.</p>
    </body></html>`;
    const check = verifyInteractiveHtml(staticHtml, 'Prosty kalkulator opłacalności fotowoltaiki');
    expect(check.ok).toBe(false);
    expect(check.controlsCount).toBe(0);
    expect(check.errors.join(' ')).toContain('kontrolkę');
  });

  it('rejects placeholder code comments like // TODO', () => {
    const todoHtml = `<!DOCTYPE html><html><body>
      <input id="kw" type="range" min="1" max="15" value="6" />
      <button id="calc">Oblicz</button>
      <div id="out"></div>
      <script>
        // TODO: dokończ obliczenia
        document.getElementById('calc').addEventListener('click', () => {});
      </script>
    </body></html>`;
    const check = verifyInteractiveHtml(todoHtml, 'Kalkulator PV');
    expect(check.ok).toBe(false);
    expect(check.hasPlaceholders).toBe(true);
  });

  it('passes a real interactive single-file HTML calculator', () => {
    const interactiveHtml = `<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><title>Kalkulator PV</title></head><body>
      <h1>Kalkulator opłacalności fotowoltaiki</h1>
      <label>Moc (kWp): <input id="kw" type="number" value="6" min="1" max="20" /></label>
      <label>Zużycie (kWh): <input id="use" type="range" value="4500" min="1000" max="12000" /></label>
      <button id="reset" type="button">Domyślne</button>
      <div id="out"></div>
      <script>
        function calc() {
          const kw = Number(document.getElementById('kw').value) || 0;
          const use = Number(document.getElementById('use').value) || 0;
          const savings = Math.round(Math.min(kw * 980, use) * 1.05);
          document.getElementById('out').textContent = savings + ' PLN / rok';
        }
        document.getElementById('kw').addEventListener('input', calc);
        document.getElementById('use').addEventListener('input', calc);
        document.getElementById('reset').addEventListener('click', () => { document.getElementById('kw').value = '6'; calc(); });
        calc();
      </script>
    </body></html>`;
    const check = verifyInteractiveHtml(interactiveHtml, 'Prosty kalkulator opłacalności fotowoltaiki');
    expect(check.ok).toBe(true);
    expect(check.controlsCount).toBe(3);
    expect(check.hasScript).toBe(true);
    expect(check.hasEventHandler).toBe(true);
  });
});
