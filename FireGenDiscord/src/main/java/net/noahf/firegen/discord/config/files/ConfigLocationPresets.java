package net.noahf.firegen.discord.config.files;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.noahf.firegen.api.FireGenVariables;
import net.noahf.firegen.api.incidents.location.IncidentLocation;
import net.noahf.firegen.discord.config.DependencyRequest;
import net.noahf.firegen.discord.config.MultiObjectConfiguration;
import net.noahf.firegen.discord.incidents.structure.location.IncidentLocationImpl;
import net.noahf.firegen.discord.incidents.structure.location.LocationPreset;
import org.jetbrains.annotations.Nullable;

import java.util.*;
import java.util.stream.Collectors;
import java.util.stream.Stream;

public class ConfigLocationPresets extends MultiObjectConfiguration<LocationPreset> {

    public ConfigLocationPresets(FireGenVariables vars) {
        super(vars, LocationPreset.class, vars.municipality() + "/" + vars.locationPresetsFile(),
                new DependencyRequest().dependOn(ConfigVenues.class).dependOn(ConfigLocationTypes.class)
        );
    }

    @Override
    public void importObject(JsonElement e) {
        Map<String, Integer> countsType = new LinkedHashMap<>();
        Map<String, Integer> countsVenue = new LinkedHashMap<>();
        for (JsonElement entry : e.getAsJsonArray().asList()) {
            LocationPreset preset = new LocationPreset(
                    entry.getAsJsonObject(),
                    this.getDependencies().get(ConfigVenues.class),
                    this.getDependencies().get(ConfigLocationTypes.class)
            );
            this.add(preset);
            countsType.merge(preset.getType().getId(), 1, Integer::sum);
            countsVenue.merge(preset.getVenue() != null ? preset.getVenue().getName() : "No Venue", 1, Integer::sum);
        }

        log("Imported " + this.count() + " preset locations: " +
                countsType.entrySet().stream()
                        .map(t -> t.getKey() + " (" + t.getValue() + ")")
                        .collect(Collectors.joining(", "))
                + " with venues " +
                countsVenue.entrySet().stream()
                .map(t -> t.getKey() + " (" + t.getValue() + ")").collect(Collectors.joining(", ")));
    }

    private String stringFromPreset(LocationPreset p) {
        String data = p.getRequiredData(p.getType().getDefaultDataDelimiter());
        if (p.getCommonName() != null) {
            return p.getCommonName() + ", " + data;
        }
        return data;
    }

    public List<String> asAutocompleteStrings() {
        return this.get().stream()
                .map(this::stringFromPreset)
                .toList();
    }

    public @Nullable IncidentLocation fromAutocomplete(String text) {
        return this.get().stream()
                .filter(p -> stringFromPreset(p).equalsIgnoreCase(text))
                .findFirst().orElse(null);
    }

    public @Nullable IncidentLocation fromAnyName(String text) {
        return this.get().stream()
                .filter(lp ->
                        (lp.getCommonName() != null ? lp.getCommonName() : "").equalsIgnoreCase(text)
                                || String.join(" ", lp.getData()).equalsIgnoreCase(text)
                )
                .findFirst().orElse(null);
    }
}
