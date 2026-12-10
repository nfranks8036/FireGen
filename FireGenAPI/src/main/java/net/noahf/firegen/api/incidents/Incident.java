package net.noahf.firegen.api.incidents;

import net.noahf.firegen.api.Contributor;
import net.noahf.firegen.api.Identifiable;
import net.noahf.firegen.api.StringSelectors;
import net.noahf.firegen.api.incidents.location.IncidentLocation;
import net.noahf.firegen.api.incidents.status.IncidentStatus;
import net.noahf.firegen.api.incidents.types.IncidentType;
import net.noahf.firegen.api.incidents.units.AssignmentStatus;
import net.noahf.firegen.api.incidents.units.Secondary;
import net.noahf.firegen.api.incidents.units.Unit;
import net.noahf.firegen.api.incidents.units.UnitAssignment;
import org.jetbrains.annotations.Nullable;

import java.util.List;
import java.util.Map;
import java.util.Set;

public interface Incident extends Identifiable, StringSelectors {

    IncidentStatus getStatus();

    void setStatus(IncidentStatus status);

    String getFormattedId();

    IncidentTime getTime();

    IncidentLocation getLocation();

    void setLocation(IncidentLocation location);

    List<String> getCrossStreets();

    void setCrossStreets(List<String> crossStreets);

    String formatCrossStreets();

    IncidentType getType();

    void setType(IncidentType type);

    IncidentLogEntry addLog(IncidentLogEntry entry);

    IncidentLogEntry addLog(Contributor<?> account, IncidentLogEntry.EntryType type, String narrative);

    void injectLog(IncidentLogEntry entry);

    List<IncidentLogEntry> getLog();

    Set<UnitAssignment> getUnitAssignments();

    void assignUnit(Unit unit, Contributor<?> contributor, AssignmentStatus type, @Nullable Secondary secondary);

    void assignUnit(Unit unit, Contributor<?> contributor, AssignmentStatus type);

    List<Contributor<?>> getContributors();

    void addContributor(Contributor<?> contributor);

    void addLink(String url, String title);

    void removeLink(String url);

    Map<String, String> getLinks();

    long getUnixLastUpdated();

    long getUnixNextStale();

    long getUnixNextClosedDueToStale();

    IncidentPublishedStatus getPublished();

    void setPublished(IncidentPublishedStatus newStatus);

    void update();


    @Override
    default List<String> asStringSelectors() {
        return List.of(getFormattedId());
    }

}
