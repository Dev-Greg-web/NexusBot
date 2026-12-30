import { describe, expect, it } from 'vitest';
import { isBackgroundComputerUseRequest } from '../utils/tasksApi';

describe('background Computer Use task detection', () => {
  it('routes explicit @computer-use commands to the durable task queue', () => {
    expect(isBackgroundComputerUseRequest('@computer-use create a small presentation')).toBe(true);
    expect(isBackgroundComputerUseRequest('Please run @computer-use and inspect this')).toBe(true);
    expect(isBackgroundComputerUseRequest('ordinary chat without the command')).toBe(false);
    expect(isBackgroundComputerUseRequest('email@computer-use.example')).toBe(false);
  });
});
