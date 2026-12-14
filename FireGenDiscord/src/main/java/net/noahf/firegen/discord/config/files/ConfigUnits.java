package net.noahf.firegen.discord.config.files;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import lombok.Getter;
import net.dv8tion.jda.api.components.selections.SelectOption;
import net.dv8tion.jda.api.entities.emoji.Emoji;
import net.noahf.firegen.api.FireGenVariables;
import net.noahf.firegen.api.incidents.units.*;
import net.noahf.firegen.discord.config.DependencyRequest;
import net.noahf.firegen.discord.config.MultiObjectConfiguration;
import net.noahf.firegen.discord.incidents.structure.units.AgencyImpl;
import net.noahf.firegen.discord.incidents.structure.units.UnitImpl;
import net.noahf.firegen.discord.incidents.structure.units.UnitTypeImpl;
import net.noahf.firegen.discord.utilities.IntList;
import net.noahf.firegen.discord.utilities.JsonUtilities;
import net.noahf.firegen.discord.utilities.Log;
import net.noahf.firegen.discord.utilities.errors.ErrorCode;
import net.noahf.firegen.discord.utilities.errors.FireGenError;
import org.jetbrains.annotations.Nullable;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static net.noahf.firegen.discord.utilities.JsonUtilities.asStr;
import static net.noahf.firegen.discord.utilities.JsonUtilities.element;

public class ConfigUnits extends MultiObjectConfiguration<Unit> {

    private @Getter List<Agency> agencies;

    private int maxUnits;

    public ConfigUnits(FireGenVariables vars) {
        super(vars, Unit.class, vars.municipality() + "/" + vars.unitsFile(),
                new DependencyRequest()
                        .dependOn(ConfigUnitTypes.class)
                        .dependOn(ConfigOperationalStatuses.class)
        );
        this.agencies = new ArrayList<>();
    }

    @Override
    public void importObject(JsonElement e) {
        JsonArray array = e.getAsJsonArray();
        ConfigUnitTypes types = this.getDependencies().get(ConfigUnitTypes.class);
        ConfigOperationalStatuses statuses = this.getDependencies().get(ConfigOperationalStatuses.class);
        OperationalStatus availableForCalls = statuses.purposeIs(OperationalStatusPurpose.UNIT_AVAILABLE_FOR_CALLS);

        List<JsonElement> agencyElements = array.asList();
        List<String> seenAgencyShorts = new ArrayList<>();
        List<String> seenUnitShorts = new ArrayList<>();
        int lastUnitCount = 0;
        for (int i = 0; i < agencyElements.size(); i++) {
            JsonObject agencyObj = agencyElements.get(i).getAsJsonObject();

            JsonElement element = agencyObj.get("emoji");
            Emoji emoji = element != null && !element.isJsonNull() ? Emoji.fromFormatted(element.getAsString()) : null;
            String agencyShortName = asStr(agencyObj, "short");
            if (seenAgencyShorts.contains(agencyShortName)) {
                throw new FireGenError(
                        ErrorCode.ALREADY_EXISTS,
                        "Agency already exists with name '" + agencyShortName + "'"
                );
            }
            seenAgencyShorts.add(agencyShortName);
            Agency agency = new AgencyImpl(
                    asStr(agencyObj, "title"),
                    asStr(agencyObj, "short"),
                    asStr(agencyObj, "format"),
                    asStr(agencyObj, "station"),
                    AgencyType.valueOf(asStr(agencyObj, "type")),
                    emoji,
                    i,
                    new ArrayList<>(),
                    lastUnitCount
            );

            List<JsonElement> unitElements = element(agencyObj, "units").getAsJsonArray().asList();
            this.findUnits(unitElements, types, availableForCalls, lastUnitCount, agency, emoji, seenUnitShorts);

            this.addAll(agency.getUnits());
            this.agencies.add(agency);

            lastUnitCount = lastUnitCount + agency.getUnits().size();
        }

        List<Agency> agencies = this.agencies.reversed();
        for (int i = 0; i < agencies.size(); i++) {
            Agency agency = agencies.get(i);
            Unit unit = new UnitImpl(agency.getShorthand(), agency.getTitle(), agency.getFormatted(),
                    ((AgencyImpl)agency).getEmoji(), agency, UnitTypeImpl.AGENCY,
                    Integer.MIN_VALUE, Integer.MIN_VALUE + i, null, true,
                    SelectOption.of(agency.getTitle(), agency.getShorthand())
                            .withDescription(null)
                            .withEmoji(((AgencyImpl)agency).getEmoji())
            );
            unit.setOperationalStatus(availableForCalls);
            this.get().addFirst(unit);
        }

        maxUnits = lastUnitCount;

        log("Imported " + this.count() + " units (" + agencies.size() + " agencies).");
    }

    private void findUnits(List<JsonElement> unitElements, ConfigUnitTypes types, OperationalStatus status, int lastUnitCount, Agency agency, Emoji emoji, List<String> seenUnits) {
        for (int j = 0; j < unitElements.size(); j++) {
            JsonObject unitObj = unitElements.get(j).getAsJsonObject();

            JsonElement unitEmojiElement = JsonUtilities.element(unitObj, "emoji", true);
            Emoji unitEmoji = unitEmojiElement != null ? Emoji.fromFormatted(unitEmojiElement.getAsString()) : emoji;

            String typeStr = asStr(unitObj, "type", true);
            UnitType type = typeStr != null ?  types.fromId(typeStr) : UnitTypeImpl.CUSTOM;
            if (type == null) {
                throw new IllegalArgumentException("Entered 'type' field but type is not valid \"" + typeStr + "\". Valid fields are: " + types.get());
            }

            JsonElement numberElement = element(unitObj, "number", true);
            int number = Integer.MIN_VALUE;
            if (numberElement != null) {
                number = numberElement.getAsInt();
            }

            String basicFormatted = (type.getLonghand() != null ? type.asLonghand(number) : String.valueOf(number));
            String longhand = (this.getVars().longNameIncludesAgency() ? agency.getShorthand() + " " : "") + basicFormatted;
            String shorthand = type.getShorthand() != null ? type.asShorthand(number) : String.valueOf(number);
            String formatted = type.getFormatted() != null ? type.asFormatted(number) : basicFormatted;

            longhand = asStr(unitObj, "long", longhand);
            shorthand = asStr(unitObj, "short", shorthand);
            formatted = asStr(unitObj, "format", formatted);

            JsonElement placeholdersElement = JsonUtilities.element(unitObj, "placeholders", true);
            IntList intList = null;
            if (placeholdersElement != null && !placeholdersElement.isJsonNull()) {
                Map<String, String> placeholders = placeholdersElement.getAsJsonObject()
                        .asMap()
                        .entrySet().stream()
                        .collect(Collectors.toMap(Map.Entry::getKey, c -> c.getValue().getAsString()));
                for (Map.Entry<String, String> s : placeholders.entrySet()) {
                    if (s.getValue().contains("IntList")) {
                        intList = new IntList(s.getKey(), s.getValue());
                        continue;
                    }

                    longhand = longhand.replace(s.getKey(), s.getValue());
                    shorthand = shorthand.replace(s.getKey(), s.getValue());
                    formatted = formatted.replace(s.getKey(), s.getValue());
                }
            }

            if (seenUnits.contains(shorthand)) {
                String finalShorthand = shorthand;

                String inAgency = "<unknown>";
                Unit existing = this.fromShorthand(finalShorthand);
                if (existing != null) inAgency = existing.getAgency().getTitle();
                if (agency.getUnits().stream().anyMatch(u -> u.getShorthand().equalsIgnoreCase(finalShorthand))) inAgency = agency.getTitle();

                throw new FireGenError(
                        ErrorCode.ALREADY_EXISTS,
                        "Unit already exists with short name '" + finalShorthand + "' in agency " + inAgency + ". Attempted to load another in agency " + agency.getTitle()
                );
            }

            if (shorthand.contains(" ")) {
                throw new FireGenError(
                        ErrorCode.INVALID_INPUT,
                        "Unit short-hand cannot contain spaces or whitespace."
                );
            }

            seenUnits.add(shorthand);

            Unit unit = new UnitImpl(
                    shorthand, longhand, formatted, unitEmoji, agency,
                    type, number,
                    lastUnitCount + j, intList, false,
                    SelectOption.of(longhand, shorthand)
                            .withDescription(null)
                            .withEmoji(emoji)
            );
            unit.setOperationalStatus(status);

            agency.getUnits().add(unit);
        }
    }

    @Override
    protected void clear() {
        super.clear();
        this.agencies = new ArrayList<>();
    }

    public @Nullable Unit fromShorthand(String shorthand) {
        // check for an exact match (most common way for units to match, so it will loop this first)
        for (Unit a : this.get()) {
            if (a.getShorthand().equalsIgnoreCase(shorthand)) {
                return a;
            }
        }

        // it's possible the unit is a custom one like this
        for (Unit a : this.get()) {
            Unit c = checkAdditional(a, a.getShorthand(), shorthand);
            if (c != null) {
                return c;
            }
        }

        return null;
    }

    public @Nullable Unit fromLonghand(String longhand) {
        return fromLonghand(longhand, null);
    }

    public Unit fromLonghand(String longhand, Unit def) {
        for (Unit a : this.get()) {
            if (a.getLonghand().equalsIgnoreCase(longhand)) {
                return a;
            }
        }

        for (Unit a : this.get()) {
            Unit c = checkAdditional(a, a.getLonghand(), longhand);
            if (c != null) return c;
        }

        return def;
    }

    private Unit checkAdditional(Unit parent, String format, String input) {
        if (parent.getAdditional() == null) return null;
        if (!(parent.getAdditional() instanceof IntList intList)) return null;

        int pos = format.indexOf(intList.getKey());
        String prefix = format.substring(0, pos);
        String suffix = format.substring(pos+1);
        if (!input.startsWith(prefix) && (suffix.isEmpty() || !input.endsWith(suffix))) return null;

        String numberStr = input.substring(prefix.length(), input.length() - suffix.length());
        int number;
        try {
            number = Integer.parseInt(numberStr.strip());
        } catch (NumberFormatException e) {
            return null;
        }

        return add(
                ((AgencyImpl)parent.getAgency()).newUnit(
                        createUnit(intList, parent, number)
                )
        );
    }

    private Unit createUnit(IntList intList, Unit iParent, int integer) {
        if (!intList.isInValue(integer)) {
            Log.info("Not in value: " + integer + " and " + this.toString());
            return null;
        }

        UnitImpl parent = (UnitImpl) iParent;

        return new UnitImpl(
                reformat(intList, parent.getShorthand(), integer),
                reformat(intList, parent.getLonghand(), integer),
                reformat(intList, parent.getFormatted().replaceAll("\\s*<a?:.+?:\\d+>\\s*", " "), integer),
                parent.getEmoji(), parent.getAgency(),
                iParent.getType(), integer,
                maxUnits + integer, null, false,
                SelectOption.of("LabelPlaceholder", String.valueOf(System.currentTimeMillis()))
        );
    }

    private String reformat(IntList intList, String other, int integer) {
        return other.replaceFirst(intList.getKey(), String.valueOf(integer));
    }

    public @Nullable Agency agencyFromShorthand(String shorthand) {
        for (Agency a : this.agencies) {
            if (a.getShorthand().equalsIgnoreCase(shorthand)) {
                return a;
            }
        }
        return null;
    }

    public @Nullable Agency agencyFromLonghand(String longhand) {
        for (Agency a : this.agencies) {
            if (a.getTitle().equalsIgnoreCase(longhand)) {
                return a;
            }
        }
        return null;
    }
}
