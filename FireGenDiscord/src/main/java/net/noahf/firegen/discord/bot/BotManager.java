package net.noahf.firegen.discord.bot;

import com.github.ygimenez.exception.InvalidHandlerException;
import com.github.ygimenez.model.PaginatorBuilder;
import lombok.Getter;
import net.dv8tion.jda.api.JDA;
import net.dv8tion.jda.api.JDABuilder;
import net.dv8tion.jda.api.OnlineStatus;
import net.dv8tion.jda.api.entities.Activity;
import net.dv8tion.jda.api.requests.GatewayIntent;
import net.dv8tion.jda.api.utils.cache.CacheFlag;
import net.noahf.firegen.api.incidents.SystemMunicipality;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.actions.listeners.ButtonDetector;
import net.noahf.firegen.discord.actions.listeners.ContextMenuDetector;
import net.noahf.firegen.discord.actions.listeners.ModalDetector;
import net.noahf.firegen.discord.actions.listeners.StringSelectDetector;
import net.noahf.firegen.discord.bot.channels.ChannelManager;
import net.noahf.firegen.discord.bot.channels.IncidentBoard;
import net.noahf.firegen.discord.command.registered.Agencies;
import net.noahf.firegen.discord.command.registered.UnitInfo;
import net.noahf.firegen.discord.command.registered.Units;
import net.noahf.firegen.discord.config.ConfigManager;
import net.noahf.firegen.discord.config.files.ConfigMunicipality;
import net.noahf.firegen.discord.incidents.IncidentManager;
import net.noahf.firegen.discord.utilities.Log;
import net.noahf.firegen.discord.utilities.Manager;

import java.io.InputStream;
import java.util.Map;
import java.util.Properties;

@SuppressWarnings("FieldCanBeLocal")
public class BotManager extends Manager<BotManager> {

    public static final String BUILD_INFO_FILE_NAME = "FireGenDiscord-build.properties";

    private String token = null;
    private @Getter String municipalityFolder = null;
    private @Getter String configPrefix = null;
    private @Getter String jwtSecret;
    private IncidentBoard incidentBoard;

    @Getter
    ChannelManager channelManager;

    private JDA jda;

    private @Getter final Map<Object, Object> properties;

    private long lastWarnIncidentBoard = 0L;

    public BotManager() {
        super(BotManager.class, "BotManager");

        this.properties = new Properties();
        this.channelManager = new ChannelManager(this);
        try (InputStream input = this.getClass().getClassLoader()
                .getResourceAsStream(BUILD_INFO_FILE_NAME)
        ) {
            ((Properties)this.properties).load(input);
        } catch (Exception exception) {
            Log.error("Failed to import Bot information from " + BUILD_INFO_FILE_NAME, exception);
        }

        Properties prop = (Properties) this.properties;
        Log.info("FireGen environment: " + System.getProperty("os.name") + " (v" + System.getProperty("os.version") + ") and Java " + System.getProperty("java.version") + " (" + System.getProperty("java.vendor") + ")");
        Log.info("FireGen compiled on: " + prop.getProperty("builderOs") + " (v" + prop.getProperty("builderVersion") + ") and Java " + prop.getProperty("currentJavaVersion") + " (" + prop.getProperty("currentJavaVendor") + ")");
        Log.debug(this.getClass(), "*** FireGen enabled with debug mode enabled. ***");

        try {
            token = getExternalInfo("TOKEN");
            municipalityFolder = getExternalInfo("MUNICIPALITY");
            configPrefix = getExternalInfo("CONFIG_PREFIX");
            jwtSecret = getExternalInfo("JWT_SECRET");
        } catch (Exception exception) {
            Log.error("Failed to find token from environment: " + exception, exception);
        }

        Log.info("Checking for required information...");
        assertPropertyNotNull("TOKEN", token);
        assertPropertyNotNull("MUNICIPALITY", municipalityFolder);
        assertPropertyNotNull("JWT_SECRET", jwtSecret);

        configPrefix = getOr(configPrefix, "");
    }

    public BotManager startJda() throws InterruptedException, InvalidHandlerException {
        Log.info("Building JDA...");
        Log.info("-".repeat(20) + " [JDA START] " + "-".repeat(20));
        this.jda = JDABuilder.createDefault(token)
                .setActivity(Activity.customStatus("Listening to the radio"))
                .setStatus(OnlineStatus.ONLINE)
                .disableCache(
                        CacheFlag.SCHEDULED_EVENTS, CacheFlag.VOICE_STATE
                )
                .setEnabledIntents(
                        GatewayIntent.MESSAGE_CONTENT, GatewayIntent.GUILD_EXPRESSIONS
                )
                .addEventListeners(
                        new ButtonDetector(), new ModalDetector(),
                        new StringSelectDetector(), new Units.UnitsRefreshButtonDetector(),
                        new ContextMenuDetector(), new UnitInfo.UnitInfoDetailsListener(),
                        new Agencies.AgencyDetailsListener()
                )
                .build()
                .awaitReady();
        this.channelManager.startImport();
        this.incidentBoard = new IncidentBoard(this.channelManager);
        Log.info("-".repeat(20) + " [ JDA END ] " + "-".repeat(20));

        PaginatorBuilder.createPaginator(jda)
                .setOnRemove((i) -> {})
                .setDeleteOnCancel(false)
                .activate();
        return this;
    }

    private String getExternalInfo(String key) {
        return (System.getenv().getOrDefault(key, System.getProperty(key)));
    }

    private void assertPropertyNotNull(String objectName, Object object) {
        if (object == null) {
            throw new RuntimeException("Cannot find " + objectName + " (" + objectName + " = null). Try setting an environmental variable or property and re-run the program.");
        }
    }

    private <T> T getOr(T object, T def) {
        if (object == null) {
            return def;
        }
        return object;
    }

    public JDA jda() {
        return this.jda;
    }

    public void changeMunicipality(String newMunicipality) {
        Log.info("Changing municipality from '" + this.municipalityFolder + "' to '" + newMunicipality + "'...");
        this.municipalityFolder = newMunicipality;
        Main.config = new ConfigManager(this).startImport();

        IncidentManager old = Main.incidents;
        Main.incidents = new IncidentManager(Main.config);
        Main.incidents.commitIncident(old.getIncidents());
        Main.incidents.addUnitStatuses(old.getAssignments());

        this.setStatus();
    }

    public void setStatus() {
        String status = getStatus(Main.config.get(ConfigMunicipality.class).get());
        this.jda().getPresence().setActivity(Activity.customStatus(status));
        Log.info("Set bot status to '" + status + "'");
    }

    public void refreshIncidentBoard() {
        try {
            this.incidentBoard.sendEdited();
        } catch (Exception exception) {
            if (exception instanceof IllegalStateException
                    && exception.getMessage().contains("Expected messages to exist")
            ) {
                if (System.currentTimeMillis() - lastWarnIncidentBoard > 300_000) return;

                lastWarnIncidentBoard = System.currentTimeMillis();
                Log.warn("Incident Board message does not exist. ");
                return;
            }

            Log.error("Failed to reload Incident Board: " + exception, exception);
        }
    }

    private String getStatus(SystemMunicipality municipality) {
        final String PRIMARY_TEXT = "Listening to the radio";
        String status = PRIMARY_TEXT + " in " + municipality.getName();

        if (status.length() > Activity.MAX_ACTIVITY_NAME_LENGTH) {
            status = PRIMARY_TEXT + " in " + municipality.getShortName();
        }

        if (status.length() > Activity.MAX_ACTIVITY_NAME_LENGTH) {
            status = PRIMARY_TEXT;
        }

        return status;
    }

}
