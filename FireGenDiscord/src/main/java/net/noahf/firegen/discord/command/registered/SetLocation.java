package net.noahf.firegen.discord.command.registered;

import net.dv8tion.jda.api.entities.User;
import net.dv8tion.jda.api.events.interaction.command.CommandAutoCompleteInteractionEvent;
import net.dv8tion.jda.api.events.interaction.command.SlashCommandInteractionEvent;
import net.dv8tion.jda.api.interactions.AutoCompleteQuery;
import net.dv8tion.jda.api.interactions.commands.OptionMapping;
import net.dv8tion.jda.api.interactions.commands.OptionType;
import net.dv8tion.jda.api.interactions.commands.build.SubcommandData;
import net.noahf.firegen.api.incidents.location.IncidentLocation;
import net.noahf.firegen.api.incidents.location.LocationField;
import net.noahf.firegen.api.incidents.location.LocationType;
import net.noahf.firegen.api.incidents.location.LocationVenue;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.actions.registered.EditCrossStreets;
import net.noahf.firegen.discord.actions.registered.EditLocation;
import net.noahf.firegen.discord.actions.registered.EditMode;
import net.noahf.firegen.discord.bot.DiscordMessages;
import net.noahf.firegen.discord.command.Command;
import net.noahf.firegen.discord.command.CommandFlags;
import net.noahf.firegen.discord.config.files.ConfigLocationPresets;
import net.noahf.firegen.discord.config.files.ConfigLocationTypes;
import net.noahf.firegen.discord.config.files.ConfigVenues;
import net.noahf.firegen.discord.incidents.structure.IncidentImpl;
import net.noahf.firegen.discord.incidents.structure.location.IncidentLocationImpl;
import net.noahf.firegen.discord.incidents.structure.location.LocationPreset;
import net.noahf.firegen.discord.services.ServiceResponse;
import net.noahf.firegen.discord.users.DiscordUser;

import javax.annotation.Nullable;
import java.util.ArrayList;
import java.util.LinkedList;
import java.util.List;

import static net.noahf.firegen.discord.bot.DiscordMessages.truncate;

public class SetLocation extends Command {

    public SetLocation() {
        super("set-location", "Sets the location of the current incident to a specific spot.",
                CommandFlags.include()
                        .subcommandData(getData(Main.config.get(ConfigLocationTypes.class)))
                        .aliases(new String[]{"sl"})
                        .finish()
                );
    }

    private static SubcommandData[] getData(ConfigLocationTypes types) {
        List<SubcommandData> subs = new ArrayList<>();
        for (LocationType type : types.get()) {
            SubcommandData thisSub = new SubcommandData(type.getShortName(), type.getDescription());
            for (LocationField field : type.getFields()) {
                String id = field.getId();
                if (!id.equalsIgnoreCase("common-name"))
                    id = field.getId().substring(field.getId().indexOf("-") + 1);

                thisSub = thisSub
                        .addOption(OptionType.STRING, id,
                                truncate(field.getDescription(), 100, "..."),
                                field.isRequired(), id.equalsIgnoreCase("venue")
                        );
            }
            subs.add(thisSub);
        }

        subs.add(new SubcommandData("preset", "Sets the location to an already-saved location.")
                .addOption(OptionType.STRING, "location", "The location to set.", true, true)
        );

        return subs.toArray(SubcommandData[]::new);
    }

    @Override
    public void command(SlashCommandInteractionEvent event) {
        event.deferReply(true).queue();
        DiscordUser user = Main.users.getByDiscordNotNull(event.getUser());
        IncidentImpl incident = (IncidentImpl) EditMode.editIncidents.get(user);

        if (incident == null) {
            DiscordMessages.error(event, "You are not currently editing an incident. " +
                    "Press 'Edit Mode' of the incident of your choice."
            );
            return;
        }

        if (!incident.getStatus().isInProgress()) {
            DiscordMessages.error(event, "This incident is closed and cannot be edited.");
            return;
        }

        if (event.getSubcommandName() == null) {
            DiscordMessages.error(event, "Expected a valid subcommand, got 'null'");
            return;
        }

        IncidentLocation location;
        ServiceResponse<?> response = ServiceResponse.successNone();
        if (event.getSubcommandName().equalsIgnoreCase("preset")) {

            ConfigLocationPresets presets = Main.config.get(ConfigLocationPresets.class);
            OptionMapping presetToUseMapping = event.getOption("location");

            if (presetToUseMapping == null) {
                DiscordMessages.error(event, "Expected a valid 'location' argument, found none.");
                return;
            }

            location = presets.fromAutocomplete(presetToUseMapping.getAsString());

            if (location == null) {
                DiscordMessages.error(event, "That is not a valid preset location: " + presetToUseMapping.getAsString());
                return;
            }

        } else {

            String locationTypeStr = event.getSubcommandName();
            LocationType locationType = Main.config.get(ConfigLocationTypes.class).get().stream()
                    .filter(t -> t.getShortName().equalsIgnoreCase(locationTypeStr))
                    .findFirst()
                    .orElseThrow(() -> new IllegalArgumentException("Expected value location type, got '" + locationTypeStr + "'"));

            OptionMapping venueMapping = event.getOption(LocationField.VENUE.getId());
            @Nullable LocationVenue venue = null;
            if (venueMapping != null) {
                venue = Main.config.get(ConfigVenues.class).fromName(venueMapping.getAsString());

                if (venue == null) {
                    DiscordMessages.error(event, "That venue does not exist: " + venueMapping.getAsString());
                    return;
                }
            }

            OptionMapping commonNameMapping = event.getOption(LocationField.COMMON_NAME.getId());
            String commonName = null;
            if (commonNameMapping != null) {
                commonName = commonNameMapping.getAsString();
            }

            List<String> data = new LinkedList<>();
            for (OptionMapping mapping : event.getOptions()) {
                if (List.of(LocationField.VENUE.getId(), LocationField.COMMON_NAME.getId()).contains(mapping.getName())) {
                    continue;
                }

                data.add(mapping.getAsString());
            }

            location = new IncidentLocationImpl(data, locationType, commonName, venue);
            response = Main.actions.getAction(EditLocation.class).onSubmit(incident, user, locationType, location);
        }

        if (!response.success()) {
            DiscordMessages.error(event, response.response().toString());
            return;
        }

        if (location instanceof LocationPreset preset) {
            Main.actions.getAction(EditCrossStreets.class).onSubmit(incident, user, preset.getCrossStreets());
        }

        DiscordMessages.selfDestruct(event, 5, "__Set location to:__\n" + location.format("\n", null));
    }

    @Override
    public List<String> autocomplete(CommandAutoCompleteInteractionEvent event, User user, String commandString, AutoCompleteQuery focused) {
        if (focused.getName().equalsIgnoreCase("venue")) {
            return Main.config.get(ConfigVenues.class).get().stream().map(LocationVenue::getName).toList();
        }
        if (event.getSubcommandName() != null
                && event.getSubcommandName().equalsIgnoreCase("preset")
                && focused.getName().equalsIgnoreCase("location")) {
            return CreateIncident.autocompleteLocation(focused, false);
        }
        return null;
    }
}
