package net.noahf.firegen.discord.incidents.structure.location;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import lombok.Getter;
import lombok.Setter;
import net.noahf.firegen.api.incidents.location.LocationType;
import net.noahf.firegen.api.incidents.location.LocationVenue;
import net.noahf.firegen.discord.config.files.ConfigLocationTypes;
import net.noahf.firegen.discord.config.files.ConfigVenues;
import net.noahf.firegen.discord.utilities.JsonUtilities;
import net.noahf.firegen.discord.utilities.errors.ErrorCode;
import net.noahf.firegen.discord.utilities.errors.FireGenError;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.stream.Stream;

public class LocationPreset extends IncidentLocationImpl {

    private @Setter @Getter List<String> crossStreets = new ArrayList<>();

    public LocationPreset(JsonObject object, ConfigVenues venues, ConfigLocationTypes types) {
        super(new ArrayList<>(List.of("[JsonObject", object.toString() + "]")), null, null, null, types);
        try {
            String typeStr = JsonUtilities.asStr(object, "type", false);
            LocationType type = types.fromId(typeStr);
            if (type == null) {
                throw new FireGenError(
                        ErrorCode.INVALID_INPUT,
                        "Invalid location type: " + typeStr
                );
            }
            this.setType(type);

            List<String> locationData = JsonUtilities.element(object, "data", false)
                    .getAsJsonArray()
                    .asList()
                    .stream()
                    .map(JsonElement::getAsString)
                    .map(String::toUpperCase) // require upper case for user input
                    .toList();
            this.setData(locationData);

            String venueStr = JsonUtilities.asStr(object, "venue", true);
            LocationVenue venue = null;
            if (venueStr != null) {
                venue = venues.fromName(venueStr);
            }
            this.setVenue(venue);

            String commonName = JsonUtilities.asStr(object, "common_name", true);
            if (commonName != null) commonName = commonName.toUpperCase();
            this.setCommonName(commonName);

            JsonElement crossStreetsElement = JsonUtilities.element(object, "cross_streets", true);
            JsonArray array = (crossStreetsElement != null ? crossStreetsElement.getAsJsonArray() : null);
            if (array != null && !array.asList().isEmpty()) {
                this.setCrossStreets(array
                        .asList()
                        .stream()
                        .map(JsonElement::getAsString)
                        .map(String::toUpperCase)
                        .toList()
                );
            }
        } catch (FireGenError exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IllegalStateException(
                    "An error occurred importing \"" + object.toString() + "\": " + exception,
                    exception
            );
        }
    }
}
