
const {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  AttachmentBuilder
} = require("discord.js");

require("dotenv").config();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel]
});

const TYPES = {
  support: "Hỗ trợ",
  report: "Báo cáo",
  purchase: "Mua hàng",
  other: "Khác"
};

const commands = [
  new SlashCommandBuilder()
    .setName("setup-ticket")
    .setDescription("Tạo bảng mở ticket")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  new SlashCommandBuilder()
    .setName("add")
    .setDescription("Thêm người vào ticket")
    .addUserOption(o => o.setName("user").setDescription("Người cần thêm").setRequired(true)),

  new SlashCommandBuilder()
    .setName("remove")
    .setDescription("Xóa người khỏi ticket")
    .addUserOption(o => o.setName("user").setDescription("Người cần xóa").setRequired(true)),

  new SlashCommandBuilder()
    .setName("rename")
    .setDescription("Đổi tên ticket")
    .addStringOption(o => o.setName("name").setDescription("Tên mới").setRequired(true)),

  new SlashCommandBuilder()
    .setName("claim")
    .setDescription("Nhận xử lý ticket"),

  new SlashCommandBuilder()
    .setName("close")
    .setDescription("Đóng ticket"),

  new SlashCommandBuilder()
    .setName("reopen")
    .setDescription("Mở lại ticket"),

  new SlashCommandBuilder()
    .setName("transcript")
    .setDescription("Xuất nội dung ticket")
];

function getInfo(channel) {
  const topic = channel.topic || "";
  const get = key => topic.match(new RegExp(`${key}=([^;]+)`))?.[1];
  return {
    owner: get("owner"),
    type: get("type"),
    claimed: get("claimed"),
    closed: get("closed") === "true"
  };
}

function setInfo(channel, changes) {
  const info = { ...getInfo(channel), ...changes };
  return channel.setTopic(
    `ticket;owner=${info.owner};type=${info.type};claimed=${info.claimed || "none"};closed=${info.closed}`
  );
}

function isTicket(channel) {
  return channel?.type === ChannelType.GuildText &&
    (channel.topic || "").startsWith("ticket;");
}

function isStaff(member) {
  return member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageChannels) ||
    (!!process.env.SUPPORT_ROLE_ID &&
      member.roles.cache.has(process.env.SUPPORT_ROLE_ID));
}

async function log(guild, message) {
  if (!process.env.LOG_CHANNEL_ID) return;
  const channel = guild.channels.cache.get(process.env.LOG_CHANNEL_ID);
  if (channel) await channel.send(message).catch(() => {});
}

async function closeTicket(channel, user) {
  const info = getInfo(channel);
  await channel.permissionOverwrites.edit(info.owner, {
    SendMessages: false,
    ViewChannel: true
  });
  await setInfo(channel, { closed: true });
  await channel.send(`🔒 Ticket đã được đóng bởi ${user}.`);
  await log(channel.guild, `🔒 ${channel.name} đã được đóng bởi ${user.tag}.`);
}

async function reopenTicket(channel, user) {
  const info = getInfo(channel);
  await channel.permissionOverwrites.edit(info.owner, {
    ViewChannel: true,
    SendMessages: true,
    ReadMessageHistory: true
  });
  await setInfo(channel, { closed: false });
  await channel.send(`🔓 Ticket đã được mở lại bởi ${user}.`);
  await log(channel.guild, `🔓 ${channel.name} đã được mở lại.`);
}

function controlButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("ticket-close")
      .setLabel("Đóng ticket")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger)
  );
}

client.once("ready", async () => {
  console.log(`Đã đăng nhập: ${client.user.tag}`);

  const rest = new REST({ version: "10" }).setToken(process.env.TOKEN);

  try {
    await rest.put(
      Routes.applicationGuildCommands(
        process.env.CLIENT_ID,
        process.env.GUILD_ID
      ),
      { body: commands.map(command => command.toJSON()) }
    );
    console.log("Đã đăng ký slash commands!");
  } catch (error) {
    console.error("Lỗi đăng ký lệnh:", error);
  }
});

client.on("interactionCreate", async interaction => {
  try {
        const isSelectMenu = interaction.isStringSelectMenu() && interaction.customId === "ticket-create";
    const isTicketBtn = interaction.isButton() && ["ticket-btn-purchase", "ticket-btn-support"].includes(interaction.customId);

    if (isSelectMenu || isTicketBtn) {
      await interaction.deferReply({ ephemeral: true });

      const guild = interaction.guild;
      const member = interaction.member;
      const type = isSelectMenu
        ? interaction.values[0]
        : interaction.customId.replace("ticket-btn-", "");

      const existing = guild.channels.cache.find(channel =>
        isTicket(channel) &&
        getInfo(channel).owner === interaction.user.id &&
        !getInfo(channel).closed
      );

      if (existing) {
        return interaction.editReply(
          `Bạn đang có ticket: ${existing}`
        );
      }

      const safeName = interaction.user.username
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "")
        .slice(0, 20) || "user";

      const overwrites = [
        {
          id: guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel]
        },
        {
          id: interaction.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles
          ]
        },
        {
          id: client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.ManageChannels
          ]
        }
      ];

      if (process.env.SUPPORT_ROLE_ID) {
        overwrites.push({
          id: process.env.SUPPORT_ROLE_ID,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        });
      }

      const channel = await guild.channels.create({
        name: `ticket-${type}-${safeName}`,
        type: ChannelType.GuildText,
        ...(process.env.TICKET_CATEGORY_ID
          ? { parent: process.env.TICKET_CATEGORY_ID }
          : {}),
        topic: `ticket;owner=${interaction.user.id};type=${type};claimed=none;closed=false`,
        permissionOverwrites: overwrites
      });

      const embed = new EmbedBuilder()
        .setColor("#7028A8")
        .setTitle("RUTHLESS TICKET")
        .setDescription(
          `Xin chào ${interaction.user}!\n\n` +
          `**Loại ticket:** ${TYPES[type]}\n` +
          "Vui lòng mô tả vấn đề của bạn. Nhân viên hỗ trợ sẽ phản hồi sớm nhất."
        )
        .setFooter({ text: "ruthless TICKET • Support System" })
        .setTimestamp();

      await channel.send({
        content: `${interaction.user} ${process.env.SUPPORT_ROLE_ID ? `<@&${process.env.SUPPORT_ROLE_ID}>` : ""}`,
        embeds: [embed],
        components: [controlButtons()]
      });

      await interaction.editReply(`Ticket của bạn đã được tạo: ${channel}`);
      await log(guild, `🎫 ${channel} được tạo bởi ${interaction.user.tag}.`);
      return;
    }

    if (interaction.isButton()) {
      const channel = interaction.channel;

      if (interaction.customId === "ticket-close") {
        if (!isTicket(channel)) {
          return interaction.reply({ content: "Đây không phải ticket.", ephemeral: true });
        }

        const info = getInfo(channel);
        if (interaction.user.id !== info.owner && !isStaff(interaction.member)) {
          return interaction.reply({ content: "Bạn không có quyền đóng ticket này.", ephemeral: true });
        }

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("ticket-confirm-close")
            .setLabel("Xác nhận đóng")
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId("ticket-cancel-close")
            .setLabel("Hủy")
            .setStyle(ButtonStyle.Secondary)
        );

        return interaction.reply({
          content: "Bạn có chắc chắn muốn đóng ticket?",
          components: [row],
          ephemeral: true
        });
      }

      if (interaction.customId === "ticket-confirm-close") {
        if (!isTicket(channel)) {
          return interaction.reply({ content: "Không tìm thấy ticket.", ephemeral: true });
        }
        const info = getInfo(channel);
        if (interaction.user.id !== info.owner && !isStaff(interaction.member)) {
          return interaction.reply({ content: "Bạn không có quyền.", ephemeral: true });
        }
        await interaction.update({ content: "Đang đóng ticket...", components: [] });
        await closeTicket(channel, interaction.user.tag);
        return;
      }

      if (interaction.customId === "ticket-cancel-close") {
        return interaction.update({ content: "Đã hủy thao tác.", components: [] });
      }
    }

    if (!interaction.isChatInputCommand()) return;
    const { commandName, channel, member, user } = interaction;

  if (commandName === "setup-ticket") {
    const embed = new EmbedBuilder()
      .setColor("#7028A8")
      .setDescription(
        `# Hệ Thống Ticket RUTHLESS STORE 🛍️\n` +
        `Chỉ Tạo Ticket khi cần thiết\n` +
        `• Nhấn nút \`Mua Hàng\` bên dưới để mở ticket mua sản phẩm.\n` +
        `• Vui lòng nhập các thông tin mà bạn đang mắc phải.\n` +
        `• tag <@&${process.env.SUPPORT_ROLE_ID}> để được hỗ trợ nhanh chóng.\n\n` +
        `> ⚠️ **Lưu ý:** \`Cấm Tạo Ticket khi không có nhu cầu.\``
      )
     
      .setFooter({ text: "ruthless TICKET" });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("ticket-btn-purchase")
        .setLabel("Mua Hàng")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId("ticket-btn-support")
        .setLabel("Support")
        .setStyle(ButtonStyle.Secondary)
    );

    return interaction.reply({
      embeds: [embed],
      components: [row]
    });
  }

    
        

    if (!isTicket(channel)) {
      return interaction.reply({
        content: "Lệnh này chỉ dùng trong phòng ticket.",
        ephemeral: true
      });
    }

    const info = getInfo(channel);

    if (commandName === "close") {
      if (user.id !== info.owner && !isStaff(member)) {
        return interaction.reply({ content: "Bạn không có quyền.", ephemeral: true });
      }
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("ticket-confirm-close")
          .setLabel("Xác nhận đóng").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("ticket-cancel-close")
          .setLabel("Hủy").setStyle(ButtonStyle.Secondary)
      );
      return interaction.reply({ content: "Bạn có chắc muốn đóng ticket?", components: [row] });
    }

    if (commandName === "reopen") {
      if (!isStaff(member)) {
        return interaction.reply({ content: "Chỉ nhân viên hỗ trợ mới được dùng lệnh này.", ephemeral: true });
      }
      if (!info.closed) {
        return interaction.reply({ content: "Ticket đang mở rồi.", ephemeral: true });
      }
      await interaction.deferReply();
      await reopenTicket(channel, user.tag);
      return interaction.editReply("Đã mở lại ticket.");
    }

    if (["add", "remove", "rename", "claim", "transcript"].includes(commandName) &&
        !isStaff(member)) {
      return interaction.reply({
        content: "Chỉ nhân viên hỗ trợ mới được dùng lệnh này.",
        ephemeral: true
      });
    }

    if (commandName === "add") {
      const target = interaction.options.getUser("user");
      await channel.permissionOverwrites.edit(target.id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true
      });
      return interaction.reply(`Đã thêm ${target} vào ticket.`);
    }

    if (commandName === "remove") {
      const target = interaction.options.getUser("user");
      const owner = getInfo(channel).owner;
      if (target.id === owner) {
        return interaction.reply({ content: "Không thể xóa chủ ticket.", ephemeral: true });
      }
      await channel.permissionOverwrites.delete(target.id).catch(() => {});
      return interaction.reply(`Đã xóa ${target} khỏi ticket.`);
    }

    if (commandName === "rename") {
      const name = interaction.options.getString("name")
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-")
        .slice(0, 90);
      await channel.setName(name || "ticket");
      return interaction.reply("Đã đổi tên ticket.");
    }

    if (commandName === "claim") {
      if (info.claimed && info.claimed !== "none") {
        return interaction.reply({ content: "Ticket đã có người nhận xử lý.", ephemeral: true });
      }
      await setInfo(channel, { claimed: user.id });
      return interaction.reply(`👤 ${user} đã nhận xử lý ticket này.`);
    }

    if (commandName === "transcript") {
      await interaction.deferReply({ ephemeral: true });

      const messages = await channel.messages.fetch({ limit: 100 });
      const ordered = [...messages.values()].reverse();

      const escapeHTML = value => String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

      const lines = ordered.map(message =>
        `<p><b>${escapeHTML(message.author.tag)}</b> ` +
        `<small>${escapeHTML(message.createdAt.toISOString())}</small><br>` +
        `${escapeHTML(message.content || "[Không có nội dung văn bản]")}</p>`
      ).join("\n");

      const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
        <title>Ticket Transcript</title></head>
        <body><h1>${escapeHTML(channel.name)}</h1>${lines}</body></html>`;

      const file = new AttachmentBuilder(
        Buffer.from(html, "utf8"),
        { name: `${channel.name}-transcript.html` }
      );

      const logChannel = process.env.LOG_CHANNEL_ID
        ? guild.channels.cache.get(process.env.LOG_CHANNEL_ID)
        : null;

      if (logChannel) {
        await logChannel.send({
          content: `📄 Transcript của ${channel.name}`,
          files: [file]
        });
        return interaction.editReply("Đã gửi transcript vào kênh log.");
      }

      return interaction.editReply({
        content: "Chưa cài LOG_CHANNEL_ID. Transcript đây:",
        files: [file]
      });
    }
  } catch (error) {
    console.error(error);
    if (interaction.isRepliable()) {
      const message = "Có lỗi xảy ra. Hãy kiểm tra quyền bot và cấu hình.";
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp({ content: message, ephemeral: true }).catch(() => {});
      } else {
        await interaction.reply({ content: message, ephemeral: true }).catch(() => {});
      }
    }
  }
});
const PREFIX = "!";

client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.guild || !message.content.startsWith(PREFIX)) return;

  const cmd = message.content.slice(PREFIX.length).trim().split(/ +/)[0].toLowerCase();
  const channel = message.channel;

  if (cmd === "close") {
    if (!isTicket(channel)) return;
    await message.reply("🔒 Đang đóng ticket...");
    await closeTicket(channel, message.author);
  }

  if (cmd === "delete") {
    if (!isTicket(channel)) return;
    await message.reply("🗑️ Phòng ticket sẽ bị xóa sau 3 giây...");
    setTimeout(() => channel.delete().catch(() => {}), 3000);
  }
});

client.login(process.env.TOKEN);
