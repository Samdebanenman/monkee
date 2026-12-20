import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { fetchContractReport, fetchContractSummaries } from '../services/contractService.js';
import { chunkContent, createTextComponentMessage } from '../services/discord.js';
import { forEachSequential } from '../utils/async.js';

export const data = new SlashCommandBuilder()
  .setName('contractreport')
  .setDescription('List helper contributions for a specific contract')
  .addStringOption(option =>
    option.setName('contract_id')
      .setDescription('Contract ID')
      .setRequired(true)
      .setAutocomplete(true)
  );

export async function execute(interaction) {
  const contractId = interaction.options.getString('contract_id', true).trim();
  const { name, totalCoops, helpers } = fetchContractReport(contractId);
  const lines = helpers.map(({ discord_id, count, breakdown }) => {
    const mainCount = breakdown.find(part => part.isMain)?.count ?? 0;
    const altCounts = breakdown.filter(part => !part.isMain).map(part => part.count);
    return `<@${discord_id}> (${count}) [${[mainCount, ...altCounts].join(' + ')}]`;
  });
  const [first, ...rest] = chunkContent([
    `Everyone who helped in: ${name}`,
    ...(lines.length ? lines : ['No helpers found.']),
    `Total coops: ${totalCoops}`,
  ]);
  const payload = content => createTextComponentMessage(content, {
    allowedMentions: { parse: [], users: [] },
    flags: helpers.length ? undefined : MessageFlags.Ephemeral,
  });

  await interaction.reply(payload(first));
  await forEachSequential(rest, chunk => interaction.followUp(payload(chunk)));
}

export async function autocomplete(interaction) {
  const focused = interaction.options.getFocused().trim().toLowerCase();
  const contracts = await fetchContractSummaries();
  const choices = contracts
    .filter(({ id, name }) => id && (id.toLowerCase().includes(focused) ||
      name?.toLowerCase().includes(focused)))
    .slice(0, 25)
    .map(({ id }) => ({ name: id, value: id }));

  await interaction.respond(choices);
}

export default { data, execute, autocomplete };
