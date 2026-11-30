package net.noahf.firegen.discord.incidents.structure.units;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.annotation.JsonSerialize;
import lombok.EqualsAndHashCode;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import net.noahf.firegen.api.Contributor;
import net.noahf.firegen.api.annotations.IgnoreStringSelector;
import net.noahf.firegen.api.incidents.Incident;
import net.noahf.firegen.api.incidents.units.*;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.config.files.ConfigAssignmentStatuses;
import net.noahf.firegen.discord.utilities.Log;
import net.noahf.firegen.discord.utilities.Time;
import net.noahf.firegen.discord.utilities.errors.ErrorCode;
import net.noahf.firegen.discord.utilities.errors.FireGenError;
import net.noahf.firegen.discord.web.serializers.UnitAssignmentSerializer;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.time.LocalDateTime;
import java.util.Comparator;
import java.util.LinkedList;
import java.util.List;

@NoArgsConstructor(force = true)
@Getter @EqualsAndHashCode(of = {"incident", "unit"})
@JsonSerialize(using = UnitAssignmentSerializer.class)
public class UnitAssignmentImpl implements UnitAssignment {

    public UnitAssignmentImpl(Incident incident,
                              Unit unit,
                              Contributor<?> contributorWhoInitiatedEvent,
                              AssignmentStatus... assignments
    ) {
        this.incident = incident;
        this.unit = unit;
        this.assignments = new LinkedList<>();
        this.radioChannel = new RadioChannelImpl("None Set", "NONE SET", 0);

        for (AssignmentStatus event : assignments) {
            this.assign(contributorWhoInitiatedEvent, event, null);
        }
    }

    private Long id;

    @Getter(onMethod_ = {@IgnoreStringSelector})
    private final transient Incident incident;

    @Getter(onMethod_ = {@IgnoreStringSelector})
    private final transient Unit unit;

    private @Setter RadioChannel radioChannel;

    private List<AssignmentEvent> assignments;

    @JsonProperty(value="incident")
    public String getIncidentNumberString() {
        return incident.getFormattedId();
    }

    @JsonProperty(value ="unit")
    public String getUnitString() {
        return unit.getShorthand();
    }

    @Override
    public AssignmentEvent getLatestAssignment() {
//        Log.warn("Assignments Length: " + assignments.size() + ", latest=" + assignments.getLast());
        return this.assignments.getLast();
    }

    public void assign(Contributor<?> contributor, AssignmentStatus newAssignment, @Nullable Secondary secondary) {
        this.assign(new AssignmentEventImpl(LocalDateTime.now(), newAssignment, contributor, secondary));
    }

    @Override
    public void clear(Contributor<?> contributor) {
        this.assign(
                contributor,
                Main.config.get(ConfigAssignmentStatuses.class).purposeIs(AssignmentStatusPurpose.UNIT_CLEAR),
                null
        );
    }

    public void assign(AssignmentEvent newEvent) {
        if (unit.getCurrentAssignment() == null) {
            unit.assign(this);
            Main.incidents.getAssignments().add(this);
        }

        if (unit.getCurrentAssignment() != this) {
            throw new FireGenError(
                    ErrorCode.UNIT_ALREADY_ASSIGNED_TO_OTHER_INCIDENT,
                    "Unit " + unit.getLonghand() + " is already assigned to the incident " + unit.getCurrentAssignment().getIncident().toString()
            );
        }

        this.assignments.add(newEvent);
        ((UnitImpl)unit).timestampUpdate();

        AssignmentStatusPurpose purpose = newEvent.getStatus().getPurpose();
        Log.info("Purpose of " + newEvent.getStatus().getName() + ": " + purpose);
        if (purpose != null && purpose.isTerminalState()) {
            Log.info("Assign To Null");
            this.unit.assign(null);
        }
    }

    @Override
    @NotNull
    public String toString() {
        AssignmentEvent latest = this.getLatestAssignment();
        return unit.getShorthand() + ":" + latest.getStatus().getName()
                + (latest.getSecondary() != null ? ">" + latest.getSecondary().toString() : "")
                ;
    }

    @SuppressWarnings("ConstantValue")
    @Override
    public int compareTo(@NotNull UnitAssignment o) {
        return Comparator
                .comparingInt((UnitAssignment ua) -> ua.getLatestAssignment().getStatus().ordinal())
                .thenComparingInt(ua -> ua.getUnit().ordinal())
                .compare(this, o);
    }
}
