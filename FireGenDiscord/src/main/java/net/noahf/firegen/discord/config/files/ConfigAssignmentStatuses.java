package net.noahf.firegen.discord.config.files;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.dv8tion.jda.api.entities.emoji.Emoji;
import net.noahf.firegen.api.FireGenVariables;
import net.noahf.firegen.api.incidents.units.AssignmentStatus;
import net.noahf.firegen.api.incidents.units.AssignmentStatusPurpose;
import net.noahf.firegen.api.incidents.units.Secondary;
import net.noahf.firegen.api.style.StatusStyle;
import net.noahf.firegen.discord.config.MultiObjectConfiguration;
import net.noahf.firegen.discord.incidents.structure.units.AssignmentStatusImpl;
import net.noahf.firegen.discord.incidents.structure.units.SecondaryImpl;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static net.noahf.firegen.discord.utilities.JsonUtilities.asStr;
import static net.noahf.firegen.discord.utilities.JsonUtilities.element;

public class ConfigAssignmentStatuses extends MultiObjectConfiguration<AssignmentStatus> {

    private final Map<AssignmentStatusPurpose, AssignmentStatus> purposeToStatus = new HashMap<>();

    public ConfigAssignmentStatuses(FireGenVariables vars) {
        super(vars, AssignmentStatus.class, vars.municipality() + "/" + vars.assignmentStatusFile());
    }

    @Override
    public void importObject(JsonElement e) {
        JsonObject root = e.getAsJsonObject();

        JsonArray tagsArray = root.getAsJsonArray("tags");
        Map<String, List<Secondary>> tags = new HashMap<>();
        if (tagsArray != null) {
            for (JsonElement element : tagsArray.asList()) {
                JsonObject object = element.getAsJsonObject();

                String name = asStr(object, "name");
                JsonArray secondariesArray = object.get("secondaries").getAsJsonArray();

                tags.put(name, secondariesArray.asList().stream()
                        .map(s -> {
                            JsonObject secondaryObj = s.getAsJsonObject();
                            JsonElement emojiElement = element(secondaryObj, "emoji", true);
                            Emoji emoji = emojiElement != null ? Emoji.fromFormatted(emojiElement.getAsString()) : null;
                            return new SecondaryImpl(
                                    asStr(secondaryObj, "name"), asStr(secondaryObj, "short"),
                                    emoji
                            );
                        })
                        .map(se -> (Secondary) se)
                        .toList()
                );
            }
            log("Imported assignment status tags " + String.join(", ", tags.keySet()));
        }

        JsonArray statuses = root.getAsJsonArray("statuses");
        this.addAll(List.of(AssignmentStatusImpl.REMOVE_UNIT, AssignmentStatusImpl.ADD_UNIT));
        for (int i = 0; i < statuses.asList().size(); i++) {
            JsonElement element = statuses.asList().get(i);
            JsonObject object = element.getAsJsonObject();

            String name = asStr(object, "name");
            String shortName = asStr(object, "short");
            String emojiStr = asStr(object, "emoji");
            Emoji emoji = Emoji.fromFormatted(emojiStr);
            String styleStr = asStr(object, "style");
            StatusStyle style = StatusStyle.fromString(styleStr);
            JsonElement purposeElement = element(object, "purpose", true);
            AssignmentStatusPurpose purpose = purposeElement != null ? AssignmentStatusPurpose.valueOf(purposeElement.getAsString()) : null;

            JsonElement secondaryTagElement = element(object, "tag", true);
            List<Secondary> secondaries = secondaryTagElement != null ?
                    tags.getOrDefault(secondaryTagElement.getAsString(), new ArrayList<>()) :
                    new ArrayList<>();

            AssignmentStatusImpl status = new AssignmentStatusImpl(name, shortName, style, emoji, i, purpose, secondaries);
            this.add(status);
        }

        log("Imported assignment statuses " + String.join(", ", this.get()));
    }

    public AssignmentStatus fromShortName(String shortName) {
        for (AssignmentStatus status : this.get()) {
            if (status.getShortName().equalsIgnoreCase(shortName)) {
                return status;
            }
        }
        return null;
    }

    public AssignmentStatus fromName(String name, AssignmentStatus def) {
        for (AssignmentStatus status : this.get()) {
            if (status.getName().equalsIgnoreCase(name)) {
                return status;
            }
        }
        return def;
    }

    public AssignmentStatus purposeIs(AssignmentStatusPurpose purpose) {
        AssignmentStatus storedStatus = purposeToStatus.get(purpose);
        if (storedStatus != null) {
            return storedStatus;
        }

        for (AssignmentStatus status : this.get()) {
            if (status.getPurpose() == purpose) {
                purposeToStatus.put(purpose, status);
                return status;
            }
        }

        throw new IllegalStateException("No assignment statuses were imported with the purpose of '" + purpose.name() + "'");
    }
}
