package net.noahf.firegen.discord.incidents.messaging;

import net.dv8tion.jda.api.EmbedBuilder;
import net.dv8tion.jda.api.entities.Message;
import net.dv8tion.jda.api.entities.MessageEmbed;
import net.dv8tion.jda.api.entities.channel.concrete.TextChannel;
import net.dv8tion.jda.api.exceptions.ErrorResponseException;
import net.noahf.firegen.api.incidents.IncidentPublishedStatus;
import net.noahf.firegen.api.incidents.location.IncidentLocation;
import net.noahf.firegen.api.incidents.location.LocationType;
import net.noahf.firegen.api.incidents.units.AssignmentEvent;
import net.noahf.firegen.api.incidents.units.Unit;
import net.noahf.firegen.api.incidents.units.UnitAssignment;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.bot.BotManager;
import net.noahf.firegen.discord.bot.DiscordMessages;
import net.noahf.firegen.discord.bot.channels.ChannelRole;
import net.noahf.firegen.discord.config.files.ConfigIncidentStatuses;
import net.noahf.firegen.discord.incidents.structure.IncidentImpl;
import net.noahf.firegen.discord.incidents.structure.IncidentStatusEmoji;
import net.noahf.firegen.discord.incidents.structure.IncidentTimeImpl;
import net.noahf.firegen.discord.incidents.structure.location.IncidentLocationImpl;
import net.noahf.firegen.discord.incidents.structure.units.UnitImpl;
import net.noahf.firegen.discord.utilities.ImmutablePair;
import net.noahf.firegen.discord.utilities.Log;

import java.net.URLEncoder;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.LinkedList;
import java.util.List;
import java.util.StringJoiner;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import java.util.stream.Collectors;

public class ReceiveMessageSender extends MessageSender {

    private long alreadySendingInitial = -1L;

    public ReceiveMessageSender(IncidentMessagingService service, IncidentImpl incident) {
        super(service, incident);

//        super.setComponents(List.of(ActionRow.of(
//                Button.primary(super.getIncident().createInteractionIdString("details"), "Details"),
//                Button.primary(super.getIncident().createInteractionIdString("log"), "Full Log")
//        )));
    }

    @Override
    public void sendInitial() {
        if (super.getIncident().getPublished() != IncidentPublishedStatus.PUBLISHED) {
            Log.debug(this.getClass(), "Incident is not PUBLISHED, ignoring this sendInitial request.");
            return;
        }

        if (!super.getMessages().isEmpty()) {
            Log.debug(this.getClass(), "Messages is NOT empty, ignoring this sendInitial request.");
            return;
        }

        if (System.currentTimeMillis() - this.alreadySendingInitial < 10_000L) {
            Log.debug(this.getClass(), "Potentially already sending a receive message (current=" + System.currentTimeMillis() + ", started=" + this.alreadySendingInitial + ", diff=" + (System.currentTimeMillis()-this.alreadySendingInitial) + ")");
            return;
        }

        Log.debug(this.getClass(), "Sending initial Receive message");
        this.alreadySendingInitial = System.currentTimeMillis();

        BotManager bot = Main.bot;

        IncidentImpl incident = super.getIncident();
        String startingMessage = "New Call- " + incident.getType().getSelectedName();

        IncidentLocation location = incident.getLocation();
        String formattedLocation = location.format();
        if (location.isSet() && !formattedLocation.isBlank()) {
            startingMessage = startingMessage + "\nWhere- " + formattedLocation;
        }

        List<UnitAssignment> attachedUnits = incident.getSortedAssignments();
        if (!attachedUnits.isEmpty()) {
            startingMessage = startingMessage + "\n" +
                    "Who- " + String.join(", ",
                    attachedUnits.stream().map(UnitAssignment::getUnit).map(Unit::getShorthand).toList()
                    );
        }

        startingMessage = startingMessage + "\nWhen- <t:" + incident.getTime().getUnix() + ":t>";

        // send a starting message to the subscribed channels, this will be quickly changed by the following edit
        List<TextChannel> channels = new ArrayList<>(bot.getChannelManager().getFor(ChannelRole.RECEIVER, incident));
        for (TextChannel channel : channels) {
            try {
                if (channel == null) {
                    Log.warn("RECEIVE - Can't send a message here. This channel does not exist! Marked for removal.");
                    continue;
                }

                if (super.getMessages().stream().map(m -> m.getChannel().asTextChannel()).toList().contains(channel)) {
                    Log.warn("RECEIVE - Currently on #" + channel.getName() + " (id " + channel.getId() + " in guild " + channel.getGuild().getId() + ")");
                    Log.warn("RECEIVE - Can't send a message here. This channel already has a message!");
                    continue;
                }

                Message message = channel.sendMessage(startingMessage)
//                        .setComponents(super.getComponents())
                        .complete();
                super.getMessages().add(message);
            } catch (Exception exception) {
                Log.error("RECEIVE - Can't send message to " + (channel != null ? channel.getName() : null) +
                        ": " + exception, exception);
            }
        }

        this.alreadySendingInitial = -1L;
    }

    @Override
    public void sendEdited() {
        ImmutablePair<String, List<MessageEmbed>> response = this.getReceivingFormat();
        for (Message message : super.getMessages()) {
            try {
                message.editMessage(DiscordMessages.truncate(response.getFirstElement(), Message.MAX_CONTENT_LENGTH, "... <message too long to display>"))
                        .setEmbeds(response.getSecondElement())
                        .queue(null, (t) -> {
                            Log.warn("Message does not exist. Removing from the list (possibly deleted by staff): " + t.toString());
                            super.getMessages().remove(message);
                        });
            } catch (Exception exception) {
                Log.error("Can't edit message: " + exception, exception);
            }
        }
    }

    public ImmutablePair<String, List<MessageEmbed>> getReceivingFormat() {
        IncidentImpl incident = super.getIncident();

        String onlineLink = (Main.config.getFireGenVariables().onlineBaseUrl() + "/#incident=" + incident.getId());
        List<String> narrativeList = super.getService().getNarrativeFormatted(incident, false, false);
        String narrativeTitle ="\n\n**Narrative:**\n";
        Function<List<String>, String> narrativeGet = (list) -> (!list.isEmpty() ? narrativeTitle + String.join("\n", list) : "");

        IncidentStatusEmoji status = Main.config.get(ConfigIncidentStatuses.class).asEmoji(incident.getStatus());
        IncidentTimeImpl time = (IncidentTimeImpl) incident.getTime();
        IncidentLocationImpl location = (IncidentLocationImpl) incident.getLocation();
        String locationLink =
                "https://www.google.com/maps/search/" + URLEncoder.encode(location.format(), Charset.defaultCharset());
        String links = incident.getLinks().isEmpty() ? ""
                : "\n**Links:** " + incident.getLinks().entrySet().stream()
                                    .map(e -> "[" + e.getValue() + "](<" + e.getKey() + ">)")
                                    .collect(Collectors.joining(", "));

        String locationFormat = "\n**Location:** ";
        if (location.isSet()) {
            locationFormat = locationFormat + location.format() +
                    (location.isSet() && !location.getType().isFallback() ? " [  ↗  ](<" + locationLink + ">)" : "");
        }

        if (!incident.getCrossStreets().isEmpty()) {
            locationFormat = (location.isSet() ? locationFormat + "\n": "\n") + "**Cross-streets:** " + incident.formatCrossStreets();
        }

        String stringForm =
                "# " + status.getEmojisFormattedCombined() + " " + incident.getType().getSelectedName() + " [ ↗ ](<" + onlineLink + ">)" +
                        "\n" +
                        "[`" + time.formatDate(Main.config.getFireGenVariables()) + "` @ `" +
                            time.formatTimeShort(Main.config.getFireGenVariables()) + "` // " +
                        "<t:" + time.getUnix() + ":R>]\n\n" +

                        "**Units:** " + this.getUnitsFormatted() + locationFormat + links;

        int totalLength = stringForm.length() + narrativeGet.apply(narrativeList).length();

        List<MessageEmbed> embedForm = new ArrayList<>();
        if (totalLength < MessageEmbed.DESCRIPTION_MAX_LENGTH && totalLength > Message.MAX_CONTENT_LENGTH) {
            embedForm.add(new EmbedBuilder()
                    .setTitle("Narrative:")
                    .setDescription(DiscordMessages.truncate(String.join("\n", narrativeList), MessageEmbed.DESCRIPTION_MAX_LENGTH, "... *unable to show full output!*"))
                    .build());
        } else {
            if (totalLength >= Message.MAX_CONTENT_LENGTH) {
                String viewOnlineIncident =
                        "`--:--` **NARRATIVE TOO LONG, VIEW ONLINE BY [CLICKING HERE](<" + onlineLink + ">), ONLY LATEST ENTRIES SHOWN**";
                int length = 0, index = 0;
                for (String entry : narrativeList.reversed()) {
                    if (stringForm.length() + length + entry.length() + viewOnlineIncident.length() + narrativeTitle.length()
                            >= Message.MAX_CONTENT_LENGTH) {
                        break;
                    }

                    length += entry.length();
                    index++;
                }

                narrativeList = new LinkedList<>(narrativeList.reversed().stream().limit(index).toList()).reversed();
                narrativeList.addFirst(viewOnlineIncident);
            }

            stringForm = stringForm + narrativeGet.apply(narrativeList);
        }

        return ImmutablePair.of(stringForm, embedForm);
    }

    private String getUnitsFormatted() {
        IncidentImpl incident = super.getIncident();
        StringJoiner joiner = new StringJoiner(", ");

        for (UnitAssignment unitAssignment : incident.getSortedAssignments()) {
            Unit unit = unitAssignment.getUnit();
            AssignmentEvent assignment = unitAssignment.getLatestAssignment();

            String returned;
            if (incident.getStatus().isInProgress()) {
                returned = ((UnitImpl) unit).getFormattedStatus(assignment);
            } else {
                // we are not going to show the statuses when an incident is closed
                // the idea being that all of them are going to be "CLEAR" anyways
                returned = unit.getFormatted();
            }

            joiner.add(returned);
        }

        return joiner.toString();
    }

    @Override
    public void onPublishEvent(IncidentPublishedStatus newStatus) {
        if (newStatus != IncidentPublishedStatus.UNPUBLISHED) {
            return;
        }

        for (Message message : super.getMessages()) {
            try {
                message.delete().complete();
            } catch (ErrorResponseException e) {
                Log.warn("RECEIVE - Attempted to delete message in " + message.getChannel().getName() + " (id " + message.getChannel().getId() + "), received error instead: " + e);
            }
        }

        super.getMessages().clear();
    }
}
