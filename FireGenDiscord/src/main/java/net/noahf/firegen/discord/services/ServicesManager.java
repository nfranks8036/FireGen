package net.noahf.firegen.discord.services;

import lombok.Getter;
import lombok.experimental.Accessors;
import net.noahf.firegen.api.Contributor;
import net.noahf.firegen.discord.utilities.ImmutablePair;

import java.util.Arrays;
import java.util.StringJoiner;
import java.util.stream.Collectors;

@Getter @Accessors(fluent = true)
public class ServicesManager {

    private final IncidentService incidents = new IncidentService();
    private final IncidentLocationService incidentLocation = new IncidentLocationService();
    private final UnitsService units = new UnitsService();



    // cyberedcake changed an Incident: type -> FIRE ALARM,
    public static String toStringFields(ImmutablePair<String, Object>... objects) {
        StringJoiner joiner = new StringJoiner(", ");
        for (ImmutablePair<String, Object> pair : objects) {
            if (pair.getSecondElement() == null) continue;

            String value = pair.getSecondElement().toString();
            if (pair.getSecondElement().getClass().isArray()) {
                Object[] array = (Object[]) pair.getSecondElement();
                value = Arrays.stream(array).toList().stream().map(Object::toString).collect(Collectors.joining(","));
            }

            joiner.add("[" + pair.getFirstElement() + ": " + value + "]");
        }
        return joiner.toString();
    }

}
