import { describe, expect, it } from 'vitest';
import { DEFAULT_DOCK, mergeDockPatches, normalizeDock } from '../utils/dockSettingsHelpers';

describe('AUDIT-020: DockSettingsTab rapid partial profile patches', () => {
  it('merges sequential partial idleProfile patches without clobbering earlier keys', () => {
    const first = mergeDockPatches({}, { idleProfile: { scale: 1.4 } });
    const second = mergeDockPatches(first, { idleProfile: { opacity: 0.65 } });
    const normalized = normalizeDock(mergeDockPatches(DEFAULT_DOCK, second) as typeof DEFAULT_DOCK);
    expect(normalized.idleProfile.scale).toBe(1.4);
    expect(normalized.idleProfile.opacity).toBe(0.65);
  });
});
