import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInteraction, createOptions } from './helpers.js';

vi.mock('../../../services/discord.js', () => ({
  createTextComponentMessage: (content, options = {}) => ({ content, ...options }),
  chunkContent: (input) => [Array.isArray(input) ? input.join('\n') : String(input)],
}));

vi.mock('../../../services/contractService.js', () => ({
  fetchActiveContracts: vi.fn(),
  fetchContractSummaries: vi.fn(),
}));

vi.mock('../../../services/coopService.js', () => ({
  findFreeCoopCodes: vi.fn(),
}));

import { execute } from '../../../commands/freecoops.js';
import { fetchActiveContracts, fetchContractSummaries } from '../../../services/contractService.js';
import { findFreeCoopCodes } from '../../../services/coopService.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('commands/freecoops', () => {
  it('rejects empty contract input', async () => {
    const interaction = createInteraction({
      options: createOptions({ strings: { contract: '' } }),
    });

    await execute(interaction);

    expect(interaction.reply).toHaveBeenCalled();
    expect(interaction.reply.mock.calls[0][0].content).toContain('Please choose a contract');
  });

  it('suggests a random code without checking coop availability', async () => {
    const interaction = createInteraction({
      options: createOptions({ strings: { contract: 'c1' } }),
    });

    await execute(interaction);

    expect(interaction.reply.mock.calls[0][0].content).toMatch(
      /^Don't use the default -oo coops.*like `(?!000)\d{3}[a-z]oo`\.$/
    );
    expect(fetchActiveContracts).not.toHaveBeenCalled();
    expect(fetchContractSummaries).not.toHaveBeenCalled();
    expect(findFreeCoopCodes).not.toHaveBeenCalled();
  });

  it('wraps the suggestion in a code block when requested', async () => {
    const interaction = createInteraction({
      options: createOptions({ strings: { contract: 'c1' }, booleans: { copy: true } }),
    });

    await execute(interaction);

    expect(interaction.reply.mock.calls[0][0].content).toMatch(
      /^```\nDon't use the default -oo coops.*like (?!000)\d{3}[a-z]oo\.\n```$/
    );
  });
});
