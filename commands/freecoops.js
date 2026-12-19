import { forEachSequential } from '../utils/async.js';
import { SlashCommandBuilder } from 'discord.js';
import { fetchActiveContracts, fetchContractSummaries } from '../services/contractService.js';
import { findFreeCoopCodes } from '../services/coopService.js';
import { chunkContent, createTextComponentMessage } from '../services/discord.js';

const CONTRACT_OPTION = 'contract';

function buildCoopCodes() {
  const letters = Array.from({ length: 26 }, (_, index) => String.fromCodePoint(97 + index));
  return letters.map(prefix => `${prefix}oo`);
}

export const data = new SlashCommandBuilder()
  .setName('freecoops')
  .setDescription('Suggest a coop code for a contract')
  .addStringOption(option =>
    option
      .setName(CONTRACT_OPTION)
      .setDescription('Which contract to check (type to search or choose a preset)')
      .setRequired(true)
      .setAutocomplete(true)
  )
  .addBooleanOption(option =>
    option
      .setName('copy')
      .setDescription('Wrap the output in a code block for easier copying')
      .setRequired(false)
  );
  
export async function execute(interaction) {
  const copyOutput = interaction.options.getBoolean('copy') ?? false;
  const contractInput = (interaction.options.getString(CONTRACT_OPTION) ?? '').trim();

  if (!contractInput) {
    await interaction.reply(createTextComponentMessage('Please choose a contract to check.', { flags: 64 }));
    return;
  }

  const number = String(Math.floor(Math.random() * 999) + 1).padStart(3, '0');
  const letter = String.fromCodePoint(97 + Math.floor(Math.random() * 26));
  const code = `${number}${letter}oo`;
  const example = copyOutput ? code : `\`${code}\``;
  const message = `Don't use the default -oo coops you're used to. Instead, use a coop code you're almost certain has never been used, like ${example}.`;
  const content = copyOutput ? `\`\`\`\n${message}\n\`\`\`` : message;
  await interaction.reply(createTextComponentMessage(content));
}

// Kept for when checking default coop codes can be enabled again.
async function reportFreeCoops(interaction, contractInput, copyOutput) {
  const coopCodesToCheck = buildCoopCodes();
  const { seasonal = [], leggacy = [] } = await fetchActiveContracts();
  const summaries = await fetchContractSummaries();
  const validContractIds = new Set(summaries.map(contract => contract.id).filter(Boolean));
  const nameById = new Map(summaries.map(c => [c.id, c.name || c.id]));
  const combined = [...seasonal, ...leggacy];
  const isSpecialSelection = contractInput === '__ALL__' || contractInput === '__ALL_SEASONAL__';

  if (!isSpecialSelection && !validContractIds.has(contractInput)) {
    await interaction.reply(
      createTextComponentMessage(
        'Unknown contract id. Please choose a contract from the list or use a valid contract id.',
        { flags: 64 }
      )
    );
    return;
  }

  await interaction.deferReply();

  let selectedContracts;
  if (contractInput === '__ALL__') {
    selectedContracts = combined.map(([name, id]) => [nameById.get(id) || name, id]);
  } else if (contractInput === '__ALL_SEASONAL__') {
    selectedContracts = seasonal.map(([name, id]) => [nameById.get(id) || name, id]);
  } else {
    const matched = combined.find(([, id]) => id === contractInput);
    if (matched) {
      const [name, id] = matched;
      selectedContracts = [[nameById.get(id) || name, id]];
    } else {
      const displayName = nameById.get(contractInput) || contractInput;
      selectedContracts = [[displayName, contractInput]];
    }
  }

  if (!selectedContracts.length) {
    await interaction.editReply(createTextComponentMessage('No contracts matched your selection.', { flags: 64 }));
    return;
  }

  let resultsMessage = '';
  await forEachSequential(selectedContracts, async ([name, id]) => {
    const { filteredResults, coopCodes } = await findFreeCoopCodes(id, coopCodesToCheck);
    const line = filteredResults.length > 0
      ? `**${name}**: \`${filteredResults.join('`, `')}\`\n(${filteredResults.length}/${coopCodes.length} codes available)`
      : `**${name}**: No free coops found. Use your own code! For example: \`acoo\`, \`kazoo\`, \`igloo\`, \`gigoloo\`, etc. Be creative!`;
    resultsMessage += line + '\n\n';
  });

  const message = resultsMessage || 'No data found.';
  const chunkOptions = copyOutput ? { wrap: { prefix: '```', suffix: '```' } } : undefined;
  const chunks = chunkContent(message.split('\n'), chunkOptions);
  const [first, ...rest] = chunks;

  await interaction.editReply(createTextComponentMessage(first));
  await forEachSequential(rest, async chunk => {
    await interaction.followUp(createTextComponentMessage(chunk));
  });
}

async function buildStaticContractOptions() {
  const { seasonal = [], leggacy = [] } = await fetchActiveContracts();
  const combined = [...seasonal, ...leggacy];

  const options = [
    { name: 'All (Seasonal + Leggacy)', value: '__ALL__', description: 'Includes seasonal and leggacy' },
    { name: 'All Seasonal', value: '__ALL_SEASONAL__', description: 'Seasonal contracts only' },
    ...combined.map(([name, id]) => ({ name: `${name} (${id})`, value: id, description: id })),
  ];

  return options.slice(0, 25);
}

async function respondWithContracts(interaction, focused) {
  const contracts = await fetchContractSummaries();
  const sorted = [...contracts].sort((a, b) => (b.release ?? 0) - (a.release ?? 0));
  const lower = focused.toLowerCase();
  const filtered = sorted
    .filter(contract => {
      const id = contract.id?.toLowerCase() ?? '';
      const name = contract.name?.toLowerCase() ?? '';
      return id.includes(lower) || name.includes(lower);
    })
    .slice(0, 15)
    .map(contract => {
      const label = contract.name ? `${contract.name} (${contract.id})` : contract.id;
      const description = contract.name ? contract.id : undefined;
      return { name: label, value: contract.id, description };
    });

  await interaction.respond(filtered);
}

export async function autocomplete(interaction) {
  const focusedValue = interaction.options.getFocused() ?? '';

  if (!focusedValue.trim()) {
    const options = await buildStaticContractOptions();
    await interaction.respond(options);
    return;
  }

  // When the user starts typing, switch to contract search so they can enter any id.
  await respondWithContracts(interaction, focusedValue);
}

export default { data, execute, autocomplete };
