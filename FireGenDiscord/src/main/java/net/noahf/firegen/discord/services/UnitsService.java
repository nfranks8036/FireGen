package net.noahf.firegen.discord.services;

import net.noahf.firegen.api.incidents.Incident;
import net.noahf.firegen.api.incidents.units.Secondary;
import net.noahf.firegen.api.incidents.units.Unit;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.config.files.ConfigUnits;
import net.noahf.firegen.discord.users.FireGenUser;
import net.noahf.firegen.discord.users.Permission;
import net.noahf.firegen.discord.utilities.errors.ErrorCode;
import net.noahf.firegen.discord.utilities.errors.FireGenError;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;
import org.springframework.stereotype.Service;

@Service
public class UnitsService {

    public record UnitStatusRequest(
            String unit, String status, String secondary
    ) {}

    public ServiceResponse<?> editStatus(FireGenUser<?> user, UnitStatusRequest request, @Nullable Incident incident) {
        if (request.unit == null) {
            throw new FireGenError(
                    ErrorCode.EXPECTED_INPUT,
                    "Expected a unit to be set, found none."
            );
        }

        ConfigUnits units = Main.config.get(ConfigUnits.class);
        Unit unit = units.fromLonghand(request.unit, units.fromShorthand(request.unit));

        if (unit == null) {
            throw new FireGenError(
                    ErrorCode.UNIT_NOT_EXIST,
                    "Invalid unit: " + request.unit
            );
        }

        if (incident != null) return assignment(user, unit, request, incident);
        else return operational(user, unit, request);
    }

    private ServiceResponse<?> assignment(FireGenUser<?> user, Unit unit, UnitStatusRequest request, @NotNull Incident incident) {
        if (!user.hasPermission(Permission.EDIT_ASSIGNMENT_UNIT_STATUS)) {
            throw new FireGenError(
                    ErrorCode.NO_PERMISSION,
                    "You don't have permission to edit unit assignment statuses."
            );
        }


    }

    private ServiceResponse<?> operational(FireGenUser<?> user, Unit unit, UnitStatusRequest request) {

    }

}
