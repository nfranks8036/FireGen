package net.noahf.firegen.discord.services;

import net.noahf.firegen.api.incidents.Incident;
import net.noahf.firegen.api.incidents.units.*;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.actions.registered.EditUnits;
import net.noahf.firegen.discord.config.files.ConfigAssignmentStatuses;
import net.noahf.firegen.discord.config.files.ConfigOperationalStatuses;
import net.noahf.firegen.discord.config.files.ConfigUnits;
import net.noahf.firegen.discord.incidents.structure.units.AssignmentStatusImpl;
import net.noahf.firegen.discord.incidents.structure.units.SecondaryImpl;
import net.noahf.firegen.discord.users.FireGenUser;
import net.noahf.firegen.discord.users.Permission;
import net.noahf.firegen.discord.utilities.Log;
import net.noahf.firegen.discord.utilities.errors.ErrorCode;
import net.noahf.firegen.discord.utilities.errors.FireGenError;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;
import org.jspecify.annotations.NonNull;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;

import static net.noahf.firegen.discord.utilities.ImmutablePair.of;

@Service
public class UnitsService {

    @SuppressWarnings("unchecked")
    public record UnitStatusRequest(
            List<String> units, String status, String secondary, String incident
    ) implements ServiceRequest {
        @Override
        public @NonNull String toString() {
            return ServicesManager.toStringFields(
                    of("units", units), of("status", status), of("secondary", secondary),
                    of("incident", incident)
            );
        }
        @Override public String getAction() { return "edited units' status"; }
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
                throw new FireGenError(ErrorCode.DOES_NOT_EXIST, "Invalid unit: " + s);
            }
            units.add(unit);
        }

        ConfigAssignmentStatuses assignments = Main.config.get(ConfigAssignmentStatuses.class);
        AssignmentStatus assignment = assignments.fromName(request.status, assignments.fromShortName(request.status));

        ConfigOperationalStatuses operations = Main.config.get(ConfigOperationalStatuses.class);
        OperationalStatus operational = operations.fromName(request.status, operations.fromShortName(request.status));

        ServiceResponse<?> response;
        if (assignment != null) response = assignment(user, units, request, incident, assignment);
        else response = operational(user, units, operational);

        return response
                .onSuccess(() -> Log.info(request.toStringUser(user)));
    }

    private ServiceResponse<?> assignment(
            FireGenUser<?> user,
            List<Unit> units,
            UnitStatusRequest request,
            Incident incident,
            AssignmentStatus assignment
    ) {
        if (!user.hasPermission(Permission.EDIT_ASSIGNMENT_UNIT_STATUS)) {
            throw new FireGenError(
                    ErrorCode.NO_PERMISSION,
                    "You don't have permission to edit unit assignment statuses."
            );
        }

        if (request.status != null && assignment == null) {
            throw new FireGenError(
                    ErrorCode.DOES_NOT_EXIST,
                    "Invalid assignment status: " + request.status
            );
        }

        if (assignment == null) {
            assignment = Main.config.get(ConfigAssignmentStatuses.class)
                        .purposeIs(AssignmentStatusPurpose.UNIT_ATTACHED);
        }

        EditUnits action = Main.actions.getAction(EditUnits.class);

        Secondary secondary = null;
        if (request.secondary != null) {
            secondary = ((AssignmentStatusImpl)assignment).organizeSecondary(request.secondary);
        }
        if (secondary == null && request.secondary != null) {
            secondary = new SecondaryImpl(request.secondary, request.secondary, null);
        }

        return action.onSubmit(incident, user, new EditUnits.UnitsChangeInput(units, assignment, secondary));
    }

    private ServiceResponse<?> operational(
            FireGenUser<?> user,
            List<Unit> units,
            OperationalStatus operational
    ) {
        if (!user.hasPermission(Permission.EDIT_OPERATIONAL_UNIT_STATUS)) {
            throw new FireGenError(
                    ErrorCode.NO_PERMISSION,
                    "You don't have permission to edit unit operational statuses."
            );
        }

        if (units.isEmpty()) {
            throw new FireGenError(ErrorCode.UNIT_ATTEMPT_SET_ZERO_UNITS, "You cannot set the unit status of zero units.");
        }

        if (operational == null) {
            throw new FireGenError(ErrorCode.DOES_NOT_EXIST, "Invalid operational status.");
        }

        for (Unit unit : units) {
            if (unit.getCurrentAssignment() != null) {
                unit.getCurrentAssignment().getIncident().assignUnit(
                        unit, user,
                        Main.config.get(ConfigAssignmentStatuses.class).purposeIs(AssignmentStatusPurpose.UNIT_CLEAR),
                        null
                );
                unit.assign(null);
            }

            unit.setOperationalStatus(operational);
        }

        return ServiceResponse.success(units);
    }

}
