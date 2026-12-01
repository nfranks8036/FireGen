package net.noahf.firegen.discord.services;

import net.noahf.firegen.api.incidents.Incident;
import net.noahf.firegen.api.incidents.units.AssignmentStatus;
import net.noahf.firegen.api.incidents.units.OperationalStatus;
import net.noahf.firegen.api.incidents.units.Secondary;
import net.noahf.firegen.api.incidents.units.Unit;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.actions.registered.EditUnits;
import net.noahf.firegen.discord.config.files.ConfigAssignmentStatuses;
import net.noahf.firegen.discord.config.files.ConfigOperationalStatuses;
import net.noahf.firegen.discord.config.files.ConfigUnits;
import net.noahf.firegen.discord.incidents.structure.units.AssignmentStatusImpl;
import net.noahf.firegen.discord.incidents.structure.units.OperationalStatusImpl;
import net.noahf.firegen.discord.incidents.structure.units.SecondaryImpl;
import net.noahf.firegen.discord.users.FireGenUser;
import net.noahf.firegen.discord.users.Permission;
import net.noahf.firegen.discord.utilities.errors.ErrorCode;
import net.noahf.firegen.discord.utilities.errors.FireGenError;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;

@Service
public class UnitsService {

    public record UnitStatusRequest(
            List<String> units, String status, String secondary
    ) {
    }

    public ServiceResponse<?> editStatus(FireGenUser<?> user, UnitStatusRequest request, @Nullable Incident incident) {
        if (request.units == null) {
            throw new FireGenError(
                    ErrorCode.EXPECTED_INPUT,
                    "Expected units to be set, found none."
            );
        }

        ConfigUnits allUnits = Main.config.get(ConfigUnits.class);
        List<Unit> units = new ArrayList<>();
        for (String s : request.units) {
            Unit unit = allUnits.fromLonghand(s, allUnits.fromShorthand(s));
            if (unit == null) {
                throw new FireGenError(ErrorCode.UNIT_NOT_EXIST, "Invalid unit: " + s);
            }
            units.add(unit);
        }

        if (incident != null) return assignment(user, units, request, incident);
        else return operational(user, units, request);
    }

    private ServiceResponse<?> assignment(FireGenUser<?> user, List<Unit> units, UnitStatusRequest request, @NotNull Incident incident) {
        if (!user.hasPermission(Permission.EDIT_ASSIGNMENT_UNIT_STATUS)) {
            throw new FireGenError(
                    ErrorCode.NO_PERMISSION,
                    "You don't have permission to edit unit assignment statuses."
            );
        }

        EditUnits action = Main.actions.getAction(EditUnits.class);

        AssignmentStatus status = null;
        if (request.status != null) {
            ConfigAssignmentStatuses statuses = Main.config.get(ConfigAssignmentStatuses.class);
            status = statuses.fromName(request.status, statuses.fromShortName(request.status));

            if (status == null)
                throw new FireGenError(ErrorCode.STATUS_NOT_EXIST, "Invalid assignment status: " + request.status);
        }

        Secondary secondary = null;
        if (status != null && request.secondary != null) {
            secondary = ((AssignmentStatusImpl)status).organizeSecondary(request.secondary);
        }
        if (secondary == null && request.secondary != null) {
            secondary = new SecondaryImpl(request.secondary, request.secondary, null);
        }

        return action.onSubmit(incident, user, new EditUnits.UnitsChangeInput(units, status, secondary));
    }

    private ServiceResponse<?> operational(FireGenUser<?> user, List<Unit> units, UnitStatusRequest request) {
        if (!user.hasPermission(Permission.EDIT_OPERATIONAL_UNIT_STATUS)) {
            throw new FireGenError(
                    ErrorCode.NO_PERMISSION,
                    "You don't have permission to edit unit operational statuses."
            );
        }

        ConfigOperationalStatuses statuses = Main.config.get(ConfigOperationalStatuses.class);
        OperationalStatus status = statuses.fromName(request.status, statuses.fromShortName(request.status));

        if (units.isEmpty()) {
            throw new FireGenError(ErrorCode.UNIT_ATTEMPT_SET_ZERO_UNITS, "You cannot set the unit status of zero units.");
        }

        return null;
    }

}
