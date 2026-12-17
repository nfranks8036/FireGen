package net.noahf.firegen.discord.incidents.messaging;

import net.dv8tion.jda.api.EmbedBuilder;
import net.dv8tion.jda.api.components.MessageTopLevelComponent;
import net.dv8tion.jda.api.components.actionrow.ActionRow;
import net.dv8tion.jda.api.components.buttons.Button;
import net.dv8tion.jda.api.entities.Message;
import net.dv8tion.jda.api.entities.MessageEmbed;
import net.dv8tion.jda.api.entities.channel.concrete.TextChannel;
import net.dv8tion.jda.api.entities.channel.concrete.ThreadChannel;
import net.noahf.firegen.api.incidents.IncidentPublishedStatus;
import net.noahf.firegen.api.incidents.types.IncidentType;
import net.noahf.firegen.api.incidents.types.IncidentTypeTag;
import net.noahf.firegen.api.incidents.units.AssignmentEvent;
import net.noahf.firegen.api.incidents.units.UnitAssignment;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.bot.BotManager;
import net.noahf.firegen.discord.bot.DiscordMessages;
import net.noahf.firegen.discord.bot.channels.ChannelRole;
import net.noahf.firegen.discord.config.files.ConfigIncidentStatuses;
import net.noahf.firegen.discord.incidents.structure.IncidentImpl;
import net.noahf.firegen.discord.incidents.structure.IncidentStatusEmoji;
import net.noahf.firegen.discord.incidents.structure.location.IncidentLocationImpl;
import net.noahf.firegen.discord.incidents.structure.types.IncidentTypeImpl;
import net.noahf.firegen.discord.incidents.structure.units.AssignmentStatusImpl;
import net.noahf.firegen.discord.incidents.structure.units.SecondaryImpl;
import net.noahf.firegen.discord.incidents.structure.units.UnitImpl;
import net.noahf.firegen.discord.utilities.Log;

import java.awt.*;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.StringJoiner;
import java.util.stream.Collectors;

public class AdminMessageSender extends MessageSender {

    public AdminMessageSender(IncidentMessagingService service, IncidentImpl incident) {
        super(service, incident);

        super.setComponents(new ArrayList<>(List.of(
                // components following are the button row that are used in the admin channel
                // id should be in the format of 'firegen-<incident ID>-<command>-<additional info>'
                ActionRow.of(
                        Button.secondary("firegen-disabled-status", "Status:").asDisabled(),
                        Button.danger(super.getIncident().createInteractionIdString("status"), "Close Incident"),
                        Button.danger(super.getIncident().createInteractionIdString("publish"), "Publish")
                ),
                ActionRow.of(
                        Button.secondary("firegen-disabled-incident1", "Edit:").asDisabled(),
                        Button.primary(super.getIncident().createInteractionIdString("editmode"), "Edit Mode"),
                        Button.primary(super.getIncident().createInteractionIdString("datetime"), "Date/Time")
                ),
                ActionRow.of(
                        Button.secondary("firegen-disabled-incident2", "Edit:").asDisabled(),
                        Button.primary(super.getIncident().createInteractionIdString("location"), "Location"),
                        Button.primary(super.getIncident().createInteractionIdString("crossStreets"), "Cross"),
                        Button.primary(super.getIncident().createInteractionIdString("units"), "Units")
                ),
                ActionRow.of(
                        Button.secondary("firegen-disabled-misc", "Misc:").asDisabled(),
                        Button.primary(super.getIncident().createInteractionIdString("preview"), "Preview"),
                        Button.primary(super.getIncident().createInteractionIdString("link"), "Links"),
                        Button.primary(super.getIncident().createInteractionIdString("logs"), "Log")
                ),
                ActionRow.of(
                        Button.secondary("firegen-disabled-narrative", "Log:").asDisabled(),
                        Button.success(super.getIncident().createInteractionIdString("addnarrative"), "Add"),
                        Button.primary(super.getIncident().createInteractionIdString("notate"), "Notate"),
                        Button.danger(super.getIncident().createInteractionIdString("hidenarrative"), "Hide")
                )
        )));
    }

    @Override
    public void sendInitial() {
        if (!super.getMessages().isEmpty()) {
            return;
        }

        Log.debug(this.getClass(), "Sending initial Admin message");

        BotManager bot = Main.bot;

        // send a starting message to the admin channels, this will be quickly changed by the following edit THOUGH
        // the content will remain
        String contents = "New incident " +
                super.getIncident().getType().getSelectedName() + " created by " +
                super.getIncident().getContributors().getFirst();

        List<TextChannel> channels = new ArrayList<>(bot.getChannelManager().getFor(ChannelRole.ADMIN, super.getIncident()));
        for (TextChannel channel : channels) {
            try {
                if (channel == null) {
                    Log.warn("ADMIN - Can't send a message here. This channel does not exist! Marked for removal.");
                    continue;
                }

                Message message = channel.sendMessage(contents)
                        .setComponents(super.getComponents())
                        .complete();

                message.createThreadChannel("Incident " +
                        super.getIncident().getFormattedId() + " Discussion")
                        .setAutoArchiveDuration(ThreadChannel.AutoArchiveDuration.TIME_1_HOUR)
                        .complete();

                super.getMessages().add(message);
            } catch (Exception exception) {
                Log.error("ADMIN - Can't send message to " + (channel != null ? channel.getName() : null)
                        + ": " + exception, exception);
            }
        }
    }

    @Override
    public void sendEdited() {
        if (super.getMessages().isEmpty()) {
            throw new IllegalStateException("Expected messages to exist, found none.");
        }

        IncidentImpl incident = super.getIncident();

        // edit the admin messages with an updated admin panel
        List<MessageEmbed> adminMsg = this.getEmbed(true);
        List<MessageTopLevelComponent> buttons = super.getComponents();
        if (!incident.getStatus().isInProgress()) {
            buttons = new ArrayList<>(List.of(ActionRow.of(
                    Button.secondary("firegen-disabled-status", "Status:").asDisabled(),
                    Button.success("firegen-" + incident.getId() + "-status", "Re-open Incident")
            )));
        }

        for (Message message : super.getMessages()) {
            try {
                // add or remove the components if the status requires it
                message.editMessageComponents(buttons).queue();

                message.editMessageEmbeds(adminMsg).queue(null, (t) -> {
                    Log.warn("Admin message in #" + message.getChannel().getName() + " in " +
                            message.getGuild().getName() + " does not exist. Removing from the list " +
                            "(possibly deleted by staff).", t);
                    super.getMessages().remove(message);
                });
            } catch (Exception exception) {
                Log.error("Can't edit admin message: " + exception, exception);
            }
        }
    }

    public List<MessageEmbed> getEmbed(boolean forAdmin) {
        List<MessageEmbed> returned = new ArrayList<>();
        IncidentImpl incident = super.getIncident();

        List<String> log = super.getService().getNarrativeFormatted(incident, true, forAdmin);
        IncidentStatusEmoji status = Main.config.get(ConfigIncidentStatuses.class).asEmoji(incident.getStatus());
        IncidentTypeImpl type = (IncidentTypeImpl) incident.getType();
        long time = incident.getTime().getUnix();
        long stale = incident.getUnixNextStale();
        long autoclose = incident.getUnixNextClosedDueToStale();
        IncidentLocationImpl location = (IncidentLocationImpl) incident.getLocation();
        ReceiveMessageSender receiver = super.getService().get(ReceiveMessageSender.class);
        Color color = forAdmin ?
                new Color(255, 94, 94) :
                new Color(255, 209, 94);

        returned.add(new EmbedBuilder()
                .setTitle(forAdmin ? "ADMIN OVERVIEW" : "INCIDENT OVERVIEW")
                .setDescription("Incident `" + incident.getFormattedId() + "`"
                        + "\nStatus: " + status.getEmojisFormattedCombined()
                        + (forAdmin ? "\nMessages (" + receiver.getMessages().size() + "): " +
                                String.join(" , ", receiver.getMessages().stream().map(msg ->
                                                                                       "https://discord.com/channels/" + msg.getGuild().getId() + "/" + msg.getChannel().getId() + "/" + msg.getId()).toList())
                                    + "\nContributors (" + incident.getContributors().size() + "): " + String.join(", ", incident.getContributors().stream().map(c -> "<@" + c.getId() + ">").toList()) : "") +
                        (incident.getLinks().isEmpty() ? "" : "\nLinks (" + incident.getLinks().size() + "): " + incident.getLinks().entrySet().stream().map(e -> e.getValue() + " (" + e.getKey() + ")").collect(Collectors.joining(", "))
                        )
                )
                .addField("Call Type",
                        type + "\n\n" +
                                "Base: `" + type.getType() + "`\n" +
                                "Tag: `" + type.getTag().getTagName() + "`\n" +
                                "Qualifier: `" + this.getQualifierChoice(type) + "`",
                        true
                )
                .addField("Date/Time",
                        "Date: <t:" + time + ":d>\n" +
                                "Time: <t:" + time + ":T>\n" +
                                "Relative: <t:" + time + ":R>\n" +
                                "Stale: <t:" + stale + ":R>\n" +
                                "Auto-close: <t:" + autoclose + ":R>"
                        , true
                )
                .addField("Location",
                        "Type: `" + location.getType().getId() + "`\n" +
                                "Data: " + String.join(", ", location.getData().stream().map(s -> "`" + s + "`").toList()) + "\n" +
                                "Common Name: `" + (location.getCommonName() != null ? location.getCommonName() : " ") + "`\n" +
                                "Venue: `" + (location.getVenue() != null ? location.getVenue() : " ") + "`\n" +
                                "Cross-streets: " + (incident.getCrossStreets().isEmpty() ? "` `" : String.join(", ", incident.getCrossStreets().stream().map(s -> "`" + s + "`").toList())),
                        true
                )
                .setColor(color)
                .build());
        returned.add(new EmbedBuilder()
                .setTitle("Attached Units (" + incident.getUnitAssignments().size() + ")")
                .setDescription(this.getUnitsFormatted())
                .setColor(color)
                .build());

        String logText = String.join("\n", log);
        returned.add(new EmbedBuilder()
                .setTitle("Incident Log (" + log.size() + ")")
                .setDescription(!log.isEmpty() ? DiscordMessages.truncate(logText, MessageEmbed.DESCRIPTION_MAX_LENGTH, "... *unable to show full output*!") : "None")
                .setColor(color)
                .build());
        return returned;
    }

    public String getUnitsFormatted() {
        IncidentImpl incident = super.getIncident();
        StringJoiner respondingUnitsJoiner = new StringJoiner("\n");
        AssignmentStatusImpl current = null;

        for (UnitAssignment unitAssignment : incident.getSortedAssignments()) {
            UnitImpl unit = (UnitImpl) unitAssignment.getUnit();
            AssignmentEvent assignment = unitAssignment.getLatestAssignment();
            AssignmentStatusImpl status = (AssignmentStatusImpl) assignment.getStatus();

            if (current == null || !current.equals(status)) {
                respondingUnitsJoiner.add("- " + (
                        status.getEmoji() != null ? status.getEmoji().getFormatted() + " " : ""
                ) + status.getName());
            }

            SecondaryImpl secondary = (SecondaryImpl) assignment.getSecondary();
            respondingUnitsJoiner.add((current == null ? "  " : "") + "  - " +
                    (unit.getEmoji() != null ? unit.getEmoji().getFormatted() + " " : "") +
                    unit.getLonghand().toUpperCase() +
                    (assignment.getSecondary() != null
                            ? " (" +
                              (Objects.requireNonNull(secondary).emoji() != null ? secondary.emoji().getFormatted() + " " : "") +
                              "*" + assignment.getSecondary().shortName() + "*)"
                            : ""
                    )
            );

            current = status;
        }
        return respondingUnitsJoiner.toString().isBlank() ? "None"
                :  respondingUnitsJoiner.toString().substring(
                0, Math.min(1024, respondingUnitsJoiner.toString().length())
        );
    }

    private String getQualifierChoice(IncidentType type) {
        try {
            IncidentTypeTag tag = type.getTag();
            if (tag.getQualifiers() == null) {
                return "None";
            }
            List<String> qualifiers = tag.getQualifiers().getQualifiers();
            if (type.getQualifierChoice() > qualifiers.size() || type.getQualifierChoice() < 0) {
                return "None (OOB)";
            }
            return type.getStringQualifierChoice();
        } catch (Exception exception) {
            Log.error("Qualifier choice error for " + type, exception);
            return "None (ERR)";
        }
    }


    @Override
    public void onPublishEvent(IncidentPublishedStatus status) {
        this.getComponents().set(0, ActionRow.of(
                Button.secondary("firegen-disabled-status", "Status:").asDisabled(),
                Button.danger(super.getIncident().createInteractionIdString("status"), "Close Incident"),
                Button.danger(super.getIncident().createInteractionIdString("publish"), super.getButtonText(status.opposite()))
        ));
    }
}
