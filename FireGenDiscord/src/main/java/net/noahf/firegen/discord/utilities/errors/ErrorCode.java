package net.noahf.firegen.discord.utilities.errors;

import lombok.AllArgsConstructor;
import lombok.Getter;

@Getter @AllArgsConstructor
public enum ErrorCode {

    NO_PERMISSION("The signed in user does not have permission to perform the action."),

    NOT_CURRENTLY_EDITING("The signed in user is not currently in editing mode for their target."),

    DOES_NOT_EXIST("The signed in user entered an ID or name of a data entry that does not exist."),

    INVALID_INPUT("The signed in user entered data that is not valid."),

    ALREADY_EXISTS("The inputted data already exists in some format already on the medium, try a different value."),

    EXPECTED_INPUT("The signed in user attempted to perform an action that requires input that was not included in the request."),

    EXPECTED_OUTPUT("The API expected an output consistent with something it did not receive."),

    EXPECTED_NON_NULL_STATE("The data's end-result should have been a valid operation, but the response from the computer is empty."),

    UNIT_ATTEMPT_SET_ZERO_UNITS("The signed in user attempted to set the unit status of zero units."),

    UNIT_ALREADY_ASSIGNED_TO_OTHER_INCIDENT("The requested unit is already attached to another incident."),

    UNIT_HAS_CONTEXT_PREVENT_ADD("The requested unit cannot be added to incidents because it has additional requirements.");

    private final String briefExplanation;

    public int getCode() { return this.ordinal(); }

}
