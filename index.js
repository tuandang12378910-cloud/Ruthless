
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
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates
  ],
  partials: [Partials.Channel, Partials.Message, Partials.Reaction]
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
    if (message.content.trim().toLowerCase() === "!nicho trial") {
    await message.delete().catch(() => {});

    const promoUrl = "https://" + "promos.discord.gg/HCxVfuJt9AbXzXtSw5yRnv9J";

    const text =
      `HƯỚNG DẪN CHECK NIBI 3 THÁNG TRIAL\n\n` +
      `ĐIỀU KIỆN\n` +
      `> • Tài khoản Discord đã lập từ 3 tháng trở lên.\n` +
      `> • Chưa dùng Nibi hoặc chưa gia hạn trong 12 tháng.\n\n` +
      `CÁCH KIỂM TRA\n` +
      `> B1: Đăng nhập Discord trên trình duyệt.\n` +
      `> B2: Truy cập link kiểm tra:\n` +
      `${promoUrl}\n\n` +
      `KẾT QUẢ:\n` +
      `• Hiện “Mã này đã được đổi”: Đủ điều kiện theo hướng dẫn.\n` +
      `• Thông báo khác: Có thể chưa đủ điều kiện.\n\n` +
      `*Lưu ý: Đây là link kiểm tra, không phải link mua hàng.*`;

    return message.channel.send(text);
  }

  if (cmd === "setup") {
    if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) return;
    await message.delete().catch(() => {});

    const embed = new EmbedBuilder()
      .setColor("#7028A8")
      .setDescription(
        `# Hệ Thống Ticket RUTHLESS STORE 🛍️\n` +
        `Chỉ Tạo Ticket khi cần thiết\n` +
        `• Nhấn nút \`Mua Hàng\` bên dưới để mở ticket mua sản phẩm.\n` +
        `• Điền đầy đủ thông tin vấn đề bạn đang gặp phải.\n` +
        `• tag hỗ trợ <@&${process.env.SUPPORT_ROLE_ID}> để được hỗ trợ nhanh chóng.\n\n` +
        `> ⚠️ **Lưu ý:** \`Không Tạo Ticket khi không có nhu cầu.\``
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

    return message.channel.send({ embeds: [embed], components: [row] });
  }

    if (cmd === "banggia") {
    if (!message.member.permissions.has("Administrator")) return;

    await message.delete().catch(() => {});

    await channel.send({
      content: "@everyone",
      embeds: [
        {
          color: 0xf1c40f,
          description: "<a:nicho:1580172966581248040> **NITRO BOOST / TRIAL**\n\n✣ Nitro 1 tháng (BHF) : **90.000VND**\n✣ Nitro 2 tháng (BH1M) : **100.000VND**\n✣ Nitro 2 tháng VIP (BHF) : **140.000VND**\n✣ Nitro 1 năm (BHF) : **850.000VND**\n✣ Nitro Lần Đầu 4 tháng : **70.000VND**\n✣ Link Kích Hoạt Nitro 3M : **35.000VND**\n✣ Gỡ Thanh Toán Đỏ : **20.000VND**\n\n💌 **GIA HẠN NITRO = GMAIL**\n\n‼️ **Lưu ý khi mua hàng :**\n⚡ Hàng login sẽ yêu cầu shop đăng nhập vào tài khoản để hỗ trợ kích hoạt.\n⚡ Khách hàng vui lòng đổi lại mật khẩu sau khi đơn hàng hoàn thành."
        },
        {
          color: 0xf1c40f,
          description: "<:de_co:1580176855070150737> **DECOR/FRAMES/NPL ( LOGIN )**\nHình thức đăng nhập tài khoản, bạn cần cung cấp thông tin để mình làm đơn.\n----------------------\n♡⸝⸝ 66.000VND ➤ **22.000VND**\n♡⸝⸝ 79.000VND ➤ **33.000VND**\n♡⸝⸝ 92.000VND ➤ **45.000VND**\n♡⸝⸝ 105.000VND ➤ **60.000VND**\n♡⸝⸝ 111.000VND ➤ **85.000VND**\n♡⸝⸝ 118.000VND ➤ **73.000VND**\n♡⸝⸝ 131.000VND ➤ **90.000VND**\n♡⸝⸝ 136.000VND ➤ **95.000VND**\n♡⸝⸝ 146.000VND ➤ **105.000VND**\n♡⸝⸝ 189.000VND ➤ **130.000VND**\n----------------------\n⚠️ **Lưu ý khi mua hàng :**\n♡⸝⸝ Khách hàng vui lòng chuẩn bị tài khoản và mật khẩu chính xác trước khi gửi vào ticket."
        },
        {
          color: 0xf1c40f,
          description: "<:de_co:1580176855070150737> **DECOR/FRAMES/NPL ( G!FT )**\n✨ Dùng để tặng cho người thân, bạn bè hoặc ngại mua dạng login, k cần tk mk chỉ cần nhấn và nhận.\n\n☆ 66.000VND - - > **40.000VND**\n☆ 79.000VND - - > **50.000VND**\n☆ 92.000VND - - > **60.000VND**\n☆ 105.000VND - - > **65.000VND**\n☆ 111.000VND - - > **70.000VND**\n☆ 118.000VND - - > **80.000VND**\n☆ 131.000VND - - > **95.000VND**\n☆ 141.000VND - - > **110.000VND**\n☆ 146.000VND - - > **115.000VND**\n☆ 189.000VND - - > **135.000VND**"
        },
        {
          color: 0xf1c40f,
          description: "<a:bst:1580173069736091719>  **BOOST SERVER**\n\n↳ x2 💎 1m ≫ **20.000VND**\n↳ x2 💎 4m ≫ **40.000VND**\n↳ x14 💎 1m ≫ **140.000VND**\n↳ x20 💎 1m ≫ **200.000VND**\n↳ x14 💎 4m ≫ **280.000VND**\n↳ x20 💎 4m ≫ **400.000VND**\n↳ x28 💎 4m ≫ **560.000VND**\n\n♡⸝⸝ **LƯU Ý :**\nKhông được kick/ban bất cứ tài khoản boost nào của shop.\nĐưa đúng server không được đưa nhầm link (nên là link vĩnh viễn).\nServer không được mở Apply to join (duyệt để vào) hay Xác minh sđt.\nBắt buộc bật Lịch Sử Boost.\nBoost 1 Tháng Bảo Hành 25 Ngày | Boost 4 Tháng Bảo Hành 3 Tháng. ‼️"
        }
      ]
    });
  }
      if (cmd === "2fa") {
    await message.delete().catch(() => {});

    const sao = "<a:yune:1571584390990143621>";
    const thanhGia = "<a:emoji_30:1580238274159714420>";
    const melody = "<a:emoji_62:1580505663933513860>";

    const chPlayUrl = "https://google.com";
    const appStoreUrl = "https://apple.com";

    const text =
      `## ${sao} HƯỚNG DẪN CÀI 2FA - MÃ DỰ PHÒNG\n` +
      `• **Bước 1:** Tải app **GOOGLE AUTHENTICATOR** ở [ChPlay (Android)](${chPlayUrl}) hoặc [App Store (IOS)](${appStoreUrl})\n` +
      `• **Bước 2:** Vào app **Discord** ${melody} **Cài đặt** ${melody} **Tài khoản** ${melody} **Bật Ứng dụng xác thực** ${melody} **Copy Hash 2fa** *(ex: 5uio wqop n9kl 1njh bjaq pwiq 2thq unqa)*\n` +
      `${melody} **Bước 3:** Vào app **Google Authenticator** ${melody} Bấm dấu **+** góc phải màn hình ${melody} **Nhập Hash 2fa** vừa copy vào phần **Your key**\n` +
      `${melody} **Bước 4:** Vào app **Discord** ${melody} **Cài đặt** ${melody} **Tài khoản** ${melody} **Xem mã dự phòng** ${melody} **Xác minh từ Email**\n` +
      `${melody} Chụp hình ảnh hoặc copy mã *(ex: 0f9tyezg)* rồi gửi cho bọn mình 3-5 mã.\n\n` +
      `## ${thanhGia} LƯU Ý GIÚP CHO SHOP ${thanhGia}\n` +
      `• **KHÔNG** tắt ứng dụng xác thực (backup-code) khi bên mình chưa hoàn thành đơn\n` +
      `• Email đăng kí acc discord cài 2fa của bạn phải là **EMAIL SỐNG** (bạn cầm - bạn giữ - log được)\n` +
      `• Lần đầu cài 2fa thường disc sẽ yêu cầu bạn reset pass (gửi thư về Email), khi đó bạn reset pass rồi gửi lại **password + mã 2fa mới** cho bọn mình nhé.\n` +
      `https://youtube.com/shorts/WAL-ddpT0ss`;

    return message.channel.send(text);
  }
  if (cmd === "rule") {
    if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) return;
    await message.delete().catch(() => {});

    const sao = "<a:sao:1580613907398008852>";

    const embed = new EmbedBuilder()
      .setColor("#7028A8")
      .setTitle(`${sao} LUẬT SERVER ${sao}`)
      .setDescription(
        `${sao} **Cấm phản thầy, bán bạn.**\n\n` +
        `${sao} **Cấm hai mặt, đâm sau lưng.**\n\n` +
        `${sao} **Không thích thì nói, đừng diễn.**\n\n` +
        `${sao} **Không gây war, không phá luật.**\n\n` +
        `${sao} **Không hợp thì biến, không tiễn.**`
      )
      .setFooter({ text: "RUTHLESS" });

    return message.channel.send({ embeds: [embed] });
  }


        const bankConfigs = {
      rl: { bin: "970423", acc: "77775379999" },
      rlkun: { bin: "970422", acc: "0915124126" },
      rlhan: { bin: "971025", acc: "0934548850" }
    };

    if (bankConfigs[cmd]) {
      const { bin, acc } = bankConfigs[cmd];


  
    if (!message.member.permissions.has("Administrator") && !message.member.roles.cache.has("1579910546793431061")) return;


        let rawAmount = message.content.trim().split(/\s+/)[1];

    if (!rawAmount) return message.reply("❌ Vui lòng nhập số tiền! Ví dụ: `!rl 150k` hoặc `!rl 150000`");

    rawAmount = rawAmount.toLowerCase().replace("k", "000").replace(/[^0-9]/g, "");
    const amount = parseInt(rawAmount);
    if (isNaN(amount) || amount <= 0) return message.reply("❌ Số tiền không hợp lệ!");

    await message.delete().catch(() => {});

    const orderCode = "RL" + Math.floor(100000 + Math.random() * 900000);
    const txCode = `${Math.floor(1000 + Math.random() * 9000)} - ${Math.floor(1000 + Math.random() * 9000)}`;
    const formattedMoney = amount.toLocaleString("vi-VN") + " đ";
    function buildVietQR(bin, acc, amt, note) {
      const f = (id, val) => id + val.length.toString().padStart(2, "0") + val;
      const accInfo = f("00", "A000000727") + f("01", f("00", bin) + f("01", acc)) + f("02", "QRIBFTTA");
      
      // Tự động thêm mã định danh ví MoMo nếu là BIN 971025
      const extraField = bin === "971025" 
        ? f("05", "MOMOW2W931727540") + f("08", note) 
        : f("08", note);

      let payload = f("00", "01") + f("01", "12") + f("38", accInfo) + f("53", "704") + f("54", amt) + f("58", "VN") + f("62", extraField) + "6304";
      let crc = 0xFFFF;
      for (let i = 0; i < payload.length; i++) {
        crc ^= payload.charCodeAt(i) << 8;
        for (let j = 0; j < 8; j++) crc = (crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1;
      }
      return payload + (crc & 0xFFFF).toString(16).toUpperCase().padStart(4, "0");
    }


      
    

    const qrString = buildVietQR(bin, acc, String(amount), orderCode);     
      
    const qrUrl = "https://" + "quickchart.io/qr?size=300&text=" + encodeURIComponent(qrString);
    const qrAttachment = new AttachmentBuilder(qrUrl, { name: "qr.png" });
 

    const qrEmbed = new EmbedBuilder()
      .setColor(0xf1c40f)
      .setTitle("💳 QUÉT MÃ ĐỂ THANH TOÁN")
      .setDescription(`Vui lòng quét mã QR bên dưới hoặc chuyển khoản đúng nội dung để hệ thống xử lý đơn hàng.\n\n**Mã đơn:** \`${orderCode}\`\n**Số tiền:** \`${formattedMoney}\`\n**Nội dung CK:** \`${orderCode}\``)
      .setImage("attachment://qr.png")
      .setFooter({ text: "Vui lòng không sửa nội dung chuyển khoản!" });

    const confirmBtn = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`xacnhan_${orderCode}_${amount}_${txCode}`)
        .setLabel("✅ Xác nhận đã nhận tiền")
        .setStyle(ButtonStyle.Success)
    );

    await channel.send({ embeds: [qrEmbed], files: [qrAttachment], components: [confirmBtn] });



    
  }

  

});
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isButton()) return;
  if (!interaction.customId.startsWith("xacnhan_")) return;

  try {
    if (!interaction.member.permissions.has("Administrator")) {
      return await interaction.reply({ content: "❌ Chỉ chủ shop mới được bấm nút này!", ephemeral: true });
    }

    const [, orderCode, amountStr, txCode] = interaction.customId.split("_");
    const formattedMoney = parseInt(amountStr).toLocaleString("vi-VN") + " đ";

    const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Ho_Chi_Minh" }));
    const pad = (n) => n.toString().padStart(2, "0");
    const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())} ${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear().toString().slice(-2)}`;

    const successEmbed = new EmbedBuilder()
      .setColor(0x2ecc71)
      .setTitle("✅ THANH TOÁN THÀNH CÔNG !")
      .setDescription("Chúng tôi đã nhận được thanh toán của bạn.\nVui lòng chờ để chúng tôi hoàn thành đơn hàng!")
      .addFields(
        { name: "🧾 Mã đơn", value: "```\n" + orderCode + "\n```", inline: false },
        { name: "💰 Số tiền thanh toán", value: "```\n" + formattedMoney + "\n```", inline: false },
        { name: "👤 Mã giao dịch", value: "```\n" + txCode + "\n```", inline: false },
        { name: "🔐 Thời gian thanh toán", value: "```\n" + timeStr + "\n```", inline: false }
      )
      .setFooter({ text: `Cảm ơn bạn đã sử dụng dịch vụ! | Hôm nay lúc ${pad(now.getHours())}:${pad(now.getMinutes())}` });

    await interaction.update({ embeds: [successEmbed], files: [], components: [] });
  } catch (err) {
    console.error("Lỗi nút xác nhận:", err);
  }
});
client.on('messageCreate', async (message) => {
    if (message.author.bot) return;

    if (message.content === '!luat') {
        if (!message.member.permissions.has("Administrator")) {
            return message.reply('❌ Bạn không có quyền dùng lệnh này!');
        }

        const rulesEmbed = new EmbedBuilder()
            .setColor(0x000001)
            .setTitle('<a:bufferfly:1580789480682553466> NỘI QUY SERVER <a:bufferfly:1580789480682553466>')
            .setThumbnail(message.guild.iconURL({ dynamic: true }))
            .setDescription(
                `<a:muiten:1580789975576739862> **1.** Nghiêm cấm xúc phạm, công kích cá nhân (kể cả người nước ngoài) hoặc gây mất đoàn kết giữa các thành viên trong server.\n\n` +
                `<a:muiten:1580789975576739862> **2.** Không được tự ý gây war, khiêu khích hay kéo bè phái gây ảnh hưởng đến cộng đồng.\n\n` +
                `<a:muiten:1580789975576739862> **3.** Mọi mâu thuẫn cá nhân vui lòng tự giải quyết bên ngoài server. Không mang chuyện riêng vào làm ảnh hưởng tập thể.\n\n` +
                `> <a:muiten:1580789975576739862> **4.** Thành viên vi phạm, nếu bị phát hiện sẽ **BAN THẲNG TAY – KHÔNG CẢNH CÁO, KHÔNG NGOẠI LỆ**.`
            )
            .setImage('https://cdn.discordapp.com/attachments/1569416742491660409/1581243167867412521/55C2B047-78E9-486E-B86D-9E168495CB5F.gif?ex=6b1e66f5&is=6b1d1575&hm=91e7b3b09a62a50e17704bb1651bdaaf4fa827ed13060f03f3aae6995387d87f&')
            .setFooter({ text: 'RUTHLESS' });

        await message.delete().catch(() => {});
        await message.channel.send({ embeds: [rulesEmbed] });
    }
  const joinEmoji = '<a:emoji_119:1580634542140690578>';
  const joinEmojiId = '1580634542140690578';

  // LỆNH TẠO GIVEAWAY (!ga)
  if (message.content.startsWith('!ga ')) {
    if (!message.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
      return message.reply('❌ Bạn không có quyền tạo Giveaway!');
    }

    const args = message.content.slice(4).trim().split(/ +/);
    const timeInput = args[0];
    const winnersCount = parseInt(args[1]);
    const prize = args.slice(2).join(' ');

    if (!timeInput || isNaN(winnersCount) || winnersCount < 1 || !prize) {
      return message.reply('⚠️ Sai cú pháp! Hãy gõ: `!ga [thời_gian] [số_giải] [phần_thưởng]`\nVí dụ: `!ga 24h 1 100k`');
    }

    const unit = timeInput.slice(-1).toLowerCase();
    const amount = parseInt(timeInput.slice(0, -1));
    let durationMs = 0;

    if (isNaN(amount) || amount <= 0) {
      return message.reply('⚠️ Thời gian không hợp lệ! Ví dụ: `30m`, `12h`, `1d`.');
    }

    if (unit === 'm') durationMs = amount * 60 * 1000;
    else if (unit === 'h') durationMs = amount * 60 * 60 * 1000;
    else if (unit === 'd') durationMs = amount * 24 * 60 * 60 * 1000;
    else return message.reply('⚠️ Chỉ hỗ trợ đơn vị `m` (phút), `h` (giờ), hoặc `d` (ngày).');

    message.delete().catch(() => {});

    const endTime = Date.now() + durationMs;
    const timestamp = Math.floor(endTime / 1000);
    
    // THAY LINK ẢNH BANNER SHOP CỦA BẠN VÀO DÒNG DƯỚI
    const bannerUrl = 'https://cdn.discordapp.com/attachments/1569416742491660409/1581897169059840030/6CAA9E92-949E-4FF6-91C7-B65C9A58C675.gif?ex=6b20c80b&is=6b1f768b&hm=d1c543820e49610ec6f36fef169cec83e873a768157549a1c0d9b2bcaa718988&';

    const giveawayEmbed = new EmbedBuilder()
      .setTitle(prize)
      .setDescription(
        `${joinEmoji} Bấm emoji bên dưới để tham gia!\n\n` +
        `✦・**Ending:** <t:${timestamp}:R>\n\n` +
        `✦・**By:** ${message.author}`
      )
      .setThumbnail(message.author.displayAvatarURL({ dynamic: true }))
      .setColor('#802020')
      .setFooter({ text: `${winnersCount} giải • Ending` })
      .setTimestamp(endTime);

    if (bannerUrl.startsWith('http')) {
      giveawayEmbed.setImage(bannerUrl);
    }

    const gwMessage = await message.channel.send({
      content: '<a:canhhong:1581896191782690877> ✨ **GIVEAWAYS** ✨ <a:canhhong2:1581896247768518816>',
      embeds: [giveawayEmbed]
    });

    await gwMessage.react(joinEmoji);

    setTimeout(async () => {
      try {
        const fetchedMsg = await message.channel.messages.fetch(gwMessage.id);
        const reaction = fetchedMsg.reactions.cache.first();

        if (!reaction) return;

        const users = await reaction.users.fetch();
        const validUsers = users.filter(u => !u.bot);

        if (validUsers.size === 0) {
          return message.channel.send(`😢 Giveaway **${prize}** đã kết thúc nhưng không có ai tham gia!`);
        }

        const winners = validUsers.random(Math.min(winnersCount, validUsers.size));
        const winnerMentions = Array.isArray(winners)
          ? winners.map(w => `<@${w.id}>`).join(', ')
          : `<@${winners.id}>`;

        const endedEmbed = EmbedBuilder.from(giveawayEmbed)
          .setDescription(
            `${joinEmoji} Giveaway đã kết thúc!\n\n` +
            `✦・**Người trúng giải:** ${winnerMentions}\n` +
            `✦・**By:** ${message.author}`
          )
          .setColor('#2b2d31');

        await fetchedMsg.edit({ embeds: [endedEmbed] });
        await message.channel.send(`🎉 Chúc mừng ${winnerMentions} đã trúng giải **${prize}**! (By ${message.author})`);
      } catch (err) {
        console.error('Lỗi kết thúc giveaway:', err);
      }
    }, durationMs);
  }

  // LỆNH QUAY LẠI (!reroll)
  if (message.content.startsWith('!reroll')) {
    if (!message.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
      return message.reply('❌ Bạn không có quyền dùng lệnh này!');
    }

    const args = message.content.split(/ +/);
    const messageId = message.reference?.messageId || args[1];

    if (!messageId) {
      return message.reply('⚠️ Hãy **Reply (trả lời)** trực tiếp vào tin nhắn Giveaway và gõ `!reroll`!');
    }

     try {
    const targetMsg = await message.channel.messages.fetch({ message: messageId, force: true });
    const rawUsers = await client.rest.get(
      `/channels/${message.channel.id}/messages/${messageId}/reactions/${encodeURIComponent('<a:emoji_119:1580634542140690578>')}?limit=100`
    );

    const validUsers = rawUsers.filter(u => !u.bot);

    if (validUsers.length === 0) {
      return message.reply('😢 Không có ai hợp lệ tham gia!');
    }

    const newWinner = validUsers[Math.floor(Math.random() * validUsers.length)];
    const prizeName = targetMsg.embeds[0]?.title || 'Giveaway';

    message.delete().catch(() => {});
    await message.channel.send(`🎉 **REROLL!** Chúc mừng <@${newWinner.id}> đã trúng giải **${prizeName}**!`);
  } catch (err) {
    console.error(err);
    message.reply('❌ Không tìm thấy tin nhắn hoặc dữ liệu reaction!');
   }
  }
    if (message.content.startsWith('!chon')) {
    const coQuyen =
      message.member.permissions.has("Administrator") ||
      message.member.roles.cache.has("1579910546793431061");
    if (!coQuyen) return;

    const messageId = message.reference?.messageId;
    if (!messageId) {
      return message.reply('⚠️ Hãy **Reply (Trả lời)** vào tin nhắn giveaway cần quay thưởng và gõ `!chon`!');
    }

    try {
      const targetMsg = await message.channel.messages.fetch({ message: messageId, force: true });

      let allParticipants = new Map();
      for (const reaction of targetMsg.reactions.cache.values()) {
        const users = await reaction.users.fetch();
        users.forEach(u => {
          if (!u.bot) allParticipants.set(u.id, u);
        });
      }

      const validUsers = Array.from(allParticipants.values());
      if (validUsers.length === 0) {
        return message.reply('😢 Không tìm thấy ai đã thả emoji ở tin nhắn này!');
      }

      const winner = validUsers[Math.floor(Math.random() * validUsers.length)];
      const prizeName = targetMsg.embeds[0]?.title || 'decu sáu sáu';

      message.delete().catch(() => {});

      await message.channel.send(
        `🎉 **KẾT QUẢ GIVEAWAY!** 🎉\n` +
        `Chúc mừng ${winner} đã may mắn trúng giải **${prizeName}** (trong tổng số **${validUsers.length}** người tham gia)!`
      );
    } catch (err) {
      console.error(err);
      message.reply(`❌ Lỗi khi quét danh sách: ${err.message}`);
    }
  }
  // LỆNH TREO ROOM VOICE (!join và !leave)
  if (message.content === '!join') {
    const coQuyen =
      message.member.permissions.has("Administrator") ||
      message.member.roles.cache.has("1579910546793431061");
    if (!coQuyen) return;

    const voiceChannel = message.member.voice.channel;
    if (!voiceChannel) {
      return message.reply('⚠️ Bạn cần vào một kênh Voice trước rồi mới gọi bot vào treo!');
    }

    const { joinVoiceChannel } = require('@discordjs/voice');
    joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: message.guild.id,
      adapterCreator: message.guild.voiceAdapterCreator,
      selfDeaf: true,
      selfMute: true
    });

    return message.reply(`✅ Đã vào treo room **${voiceChannel.name}** 24/7!`);
  }

  if (message.content === '!leave') {
    const coQuyen =
      message.member.permissions.has("Administrator") ||
      message.member.roles.cache.has("1579910546793431061");
    if (!coQuyen) return;

    const { getVoiceConnection } = require('@discordjs/voice');
    const connection = getVoiceConnection(message.guild.id);
    if (connection) {
      connection.destroy();
      return message.reply('👋 Bot đã rời khỏi room voice!');
    }
    return message.reply('⚠️ Bot hiện không ở trong room voice nào.');
  }
  // LỆNH PHÁT NHẠC (!play <tên bài hoặc link> và !stop)
  if (message.content.startsWith('!play ')) {
    const voiceChannel = message.member.voice.channel;
    if (!voiceChannel) {
      return message.reply('⚠️ Bạn cần vào một kênh Voice trước rồi mới bật nhạc được!');
    }

    const query = message.content.slice(6).trim();
    if (!query) {
      return message.reply('⚠️ Nhập tên bài hát hoặc link SoundCloud! Ví dụ: `!play Lạc Trôi`');
    }

        try {
     process.env.FFMPEG_PATH = require('ffmpeg-static');
      const { joinVoiceChannel, createAudioPlayer, createAudioResource } = require('@discordjs/voice');
      const scdl = require('soundcloud-downloader').default;

      await message.reply(`🔍 Đang tìm: **${query}**...`);

      let trackUrl = '';
      let trackName = query;

      if (query.startsWith('http')) {
        const res = await fetch(query, { method: 'HEAD', redirect: 'follow' });
        trackUrl = res.url.split('?')[0];
        const info = await scdl.getInfo(trackUrl);
        trackName = info.title;
      } else {
        const searchRes = await scdl.search({ query: query, limit: 1, resourceType: 'tracks' });
        if (!searchRes.collection || searchRes.collection.length === 0) {
          return message.channel.send('❌ Không tìm thấy bài hát này trên SoundCloud!');
        }
        trackUrl = searchRes.collection[0].permalink_url;
        trackName = searchRes.collection[0].title;
      }

      const stream = await scdl.download(trackUrl);
      const resource = createAudioResource(stream);

      const connection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: message.guild.id,
        adapterCreator: message.guild.voiceAdapterCreator,
        selfDeaf: true,
        selfMute: false
      });

      const player = createAudioPlayer();
      player.play(resource);
      connection.subscribe(player);

      await message.channel.send(`🎶 Đang phát: **${trackName}**`);
    } catch (err) {
      console.error(err);
      message.channel.send(`❌ Lỗi phát nhạc: ${err.message}`);
    }
  }

  if (message.content === '!stop') {
    const { getVoiceConnection } = require('@discordjs/voice');
    const connection = getVoiceConnection(message.guild.id);
    if (connection) {
      connection.destroy();
      return message.reply('⏹️ Đã dừng phát nhạc và thoát room!');
    }
  }

});

client.login(process.env.TOKEN);






