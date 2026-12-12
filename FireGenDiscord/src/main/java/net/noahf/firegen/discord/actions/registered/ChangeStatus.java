package net.noahf.firegen.discord.actions.registered;

import net.dv8tion.jda.api.events.interaction.component.ButtonInteractionEvent;
import net.noahf.firegen.api.incidents.Incident;
import net.noahf.firegen.api.incidents.IncidentLogEntry;
import net.noahf.firegen.api.incidents.status.IncidentStatus;
import net.noahf.firegen.api.incidents.units.AssignmentStatus;
import net.noahf.firegen.api.incidents.units.AssignmentStatusPurpose;
import net.noahf.firegen.api.incidents.units.UnitAssignment;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.actions.ActionsContext;
import net.noahf.firegen.discord.actions.ButtonAction;
import net.noahf.firegen.discord.bot.DiscordMessages;
import net.noahf.firegen.discord.config.files.ConfigAssignmentStatuses;
import net.noahf.firegen.discord.incidents.structure.IncidentImpl;
import net.noahf.firegen.discord.incidents.structure.IncidentLogEntryImpl;
import net.noahf.firegen.discord.services.ServiceResponse;
import net.noahf.firegen.discord.users.FireGenUser;
import net.noahf.firegen.discord.users.Permission;
import net.noahf.firegen.discord.users.SystemUser;
import net.noahf.firegen.discord.utilities.Log;
import org.jetbrains.annotations.Nullable;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.StringJoiner;

/**
 * Represents the "Close Incident" or "Re-open Incident" buttons in the Status row.
 */
public class ChangeStatus implements ButtonAction {

    /**
     * The name of the command needed to access this class
     */
    @Override
    public String getName() {
        return "status";
    }

    /**
     * The event that occurs after pressing the 'Close Incident' or 'Re-open Incident'
     * buttons.
     */
    @Override
    public void execute(ActionsContext ctx, FireGenUser<?> user, ButtonInteractionEvent event) {
        event.deferEdit().queue();

        if (!this.checkUserPermission(event.getUser(), Permission.INCIDENT_STATUS)) {
            DiscordMessages.error(event, "You don't have permission to change an incident's status.");
            return;
        }

        IncidentImpl incident = (IncidentImpl) ctx.getIncident();

        this.onSubmit(incident, user, null);
    }

    public ServiceResponse<?> onSubmit(Incident iIncident, FireGenUser<?> user, @Nullable IncidentStatus parameterStatus) {
        IncidentImpl incident = (IncidentImpl) iIncident;

        IncidentStatus newStatus = parameterStatus;
        IncidentStatus oldStatus = incident.getStatus();
        if (newStatus == null) {
            newStatus = oldStatus.opposite();
        }

        if (newStatus.equals(incident.getStatus())) {
            return ServiceResponse.fail(user, "This incident is already set to the " + newStatus.name() + " status.");
        }

        if (newStatus.equals(IncidentStatus.CLOSED)) {
            AssignmentStatus clear = Main.config.get(ConfigAssignmentStatuses.class).purposeIs(AssignmentStatusPurpose.UNIT_CLEAR);
            Set<UnitAssignment> assignments = incident.getUnitAssignments();
            StringJoiner joiner = new StringJoiner(", ", "Units ", " " + clear.getName());
            int index = 0;
            for (UnitAssignment a : assignments) {
                if (a == null) continue;
                if (a.getLatestAssignment().getStatus().equals(clear)) continue;
                incident.assignUnit(a.getUnit(), user, clear);
                joiner.add(a.getUnit().getShorthand());
                index++;
            }
            if (index > 0)
                incident.addLog(user, IncidentLogEntry.EntryType.UNIT, joiner.toString());
        }

        incident.setStatus(newStatus);

        if (parameterStatus == null)
            incident.refreshStatus();

        incident.addContributor(user);
        String narrative = switch (newStatus) {
            case PENDING, ACTIVE -> "Incident Re-opened";
            case CLOSED -> "Incident Closed";
            default -> "Incident status changed to " + newStatus.name();
        };
        if (parameterStatus != null) {
            narrative = "Changed Incident Status: " + oldStatus.name() + " --> " + newStatus.name();
        }


        if (!user.equals(SystemUser.get())) {
            incident.addLog(user, IncidentLogEntryImpl.EntryType.STATUS, narrative);
        }

        incident.getMessagingService().sendAll();
        incident.getMessagingService().notifyPublishChange();

        return ServiceResponse.successNone();
    }

}
